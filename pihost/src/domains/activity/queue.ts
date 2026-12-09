import type { Pool, PoolClient } from "pg";
import { backgroundPool } from "../../db/pool.ts";

type Metrics = {
  last: string | null;
  timeouts: number;
  retries: number;
  processed: number;
  latencyMs: number;
  started: number;
  batch: number;
};
const stats = new WeakMap<Pool, Metrics>();
export function metrics(pool: Pool) {
  const key = backgroundPool(pool);
  let value = stats.get(key);
  if (!value) {
    value = { last: null, timeouts: 0, retries: 0, processed: 0, latencyMs: 0, started: Date.now(), batch: 128 };
    stats.set(key, value);
  }
  return value;
}

// Scan a fixed historical horizon. Late commits and dead-letter replays enter
// through the insert trigger regardless of their sequence. Repeat periodically
// to repair missing queue rows after restores. Never infer a receipt from age.
export async function reconcileActivity(pool: Pool) {
  const m = metrics(pool),
    c = await backgroundPool(pool).connect();
  try {
    await c.query("BEGIN");
    const state = (
      await c.query(
        "SELECT *,finished_at>now()-interval '10 minutes' AS recent FROM activity_repair FOR UPDATE SKIP LOCKED",
      )
    ).rows[0];
    if (!state || state.recent) {
      await c.query("COMMIT");
      return 0;
    }
    const cursor = state.finished_at ? "0" : state.cursor_seq;
    const ceiling = state.finished_at
      ? (await c.query("SELECT coalesce(max(seq),0) AS n FROM business_events")).rows[0].n
      : state.ceiling;
    const ids = (
      await c.query(
        `SELECT seq FROM business_events WHERE payload ? '_activity' AND NOT activity_projected
      AND seq>$1 AND seq<=$2 ORDER BY seq LIMIT $3`,
        [cursor, ceiling, m.batch],
      )
    ).rows.map((r) => r.seq);
    if (ids.length) {
      // Lock the source rows before checking flags again. An acknowledged
      // event can be repaired from its durable receipt without emitting twice.
      await c.query("SELECT seq FROM business_events WHERE seq=ANY($1::bigint[]) ORDER BY seq FOR UPDATE", [ids]);
      await c.query(
        `UPDATE business_events e SET activity_projected=true WHERE seq=ANY($1::bigint[])
        AND NOT activity_projected AND EXISTS(SELECT 1 FROM pi_activity_projected p WHERE p.event_seq=e.seq)`,
        [ids],
      );
      await c.query(
        `SELECT enqueue_activity(e.seq,e.ts,e.payload) FROM business_events e
        WHERE e.seq=ANY($1::bigint[]) AND NOT e.activity_projected AND e.payload ? '_activity'
        AND NOT EXISTS(SELECT 1 FROM activity_queue q WHERE q.event_seq=e.seq) ORDER BY e.seq`,
        [ids],
      );
    }
    await c.query(
      "UPDATE activity_repair SET cursor_seq=$1,ceiling=$2,finished_at=CASE WHEN $3 THEN now() ELSE NULL END",
      [ids.at(-1) ?? ceiling, ceiling, ids.length < m.batch],
    );
    await c.query("COMMIT");
    m.batch = Math.min(256, m.batch + 8);
    return ids.length;
  } catch (error) {
    await c.query("ROLLBACK");
    m.retries++;
    if ((error as any).code === "57014") m.timeouts++;
    m.batch = Math.max(1, Math.floor(m.batch / 2));
    throw error;
  } finally {
    c.release();
  }
}

export async function deferRun(c: PoolClient, run: string, problem: string) {
  await c.query(
    `UPDATE activity_runs SET failures=least(failures+1,30),problem=$2,turn=clock_timestamp(),
    retry_at=now()+make_interval(secs=>least(60,power(2,least(failures,6))::int)) WHERE run_id=$1`,
    [run, problem],
  );
}

export async function projectionStatus(pool: Pool) {
  const m = metrics(pool);
  const row = (
    await backgroundPool(pool).query(`SELECT
    (SELECT count(*)::int FROM activity_queue) pending,
    (SELECT extract(epoch FROM now()-min(created_at))::float8 FROM activity_queue) oldest_seconds,
    (SELECT count(*)::int FROM activity_runs WHERE problem IS NOT NULL) blocked_runs,
    (SELECT count(*)::int FROM activity_runs WHERE problem='gap') gaps,
    (SELECT finished_at IS NULL FROM activity_repair) reconciling,
    pg_total_relation_size('business_events')::float8 event_bytes`)
  ).rows[0];
  return {
    ...row,
    last_success: m.last,
    timeouts: m.timeouts,
    retries: m.retries,
    processed: m.processed,
    processed_per_second: (m.processed * 1000) / Math.max(1000, Date.now() - m.started),
    last_latency_ms: m.latencyMs,
  };
}

export async function deliveryState(pool: Pool, kind: "conversation" | "task", id: number) {
  const column = kind === "conversation" ? "conversation_id" : "task_id";
  const row = (
    await backgroundPool(pool).query(
      `SELECT q.final_event,r.problem,
    q.created_at<now()-interval '5 seconds' AS delayed FROM activity_queue q
    JOIN activity_runs r USING(run_id) WHERE q.${column}=$1 ORDER BY q.event_seq DESC LIMIT 1`,
      [String(id)],
    )
  ).rows[0];
  return !row ? null : row.problem || row.delayed ? "delayed" : row.final_event ? "reply" : "syncing";
}

// A provisional preview has no activity ID. Never expose raw event payloads,
// reasoning, tool arguments, or text belonging to an earlier user turn.
export async function conversationDelivery(pool: Pool, id: number) {
  const state = await deliveryState(pool, "conversation", id);
  if (!state) return null;
  if (state !== "delayed") return { state };
  const row = (
    await backgroundPool(pool).query(
      `
    WITH head AS (SELECT event_seq,final_event FROM activity_queue WHERE conversation_id=$1::text ORDER BY event_seq DESC LIMIT 1)
    SELECT left(CASE jsonb_typeof(last_reply.content)
      WHEN 'string' THEN last_reply.content #>> '{}'
      WHEN 'array' THEN (SELECT string_agg(b->>'text',chr(10) ORDER BY pos)
        FROM jsonb_array_elements(last_reply.content) WITH ORDINALITY AS blocks(b,pos)
        WHERE b->>'type'='text' AND jsonb_typeof(b->'text')='string')
      END,4001) AS preview
    FROM head h JOIN business_events e ON e.seq=h.event_seq
    CROSS JOIN LATERAL (
      SELECT m->'content' AS content FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(e.payload->'messages')='array' THEN e.payload->'messages' ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS messages(m,pos)
      WHERE m->>'role'='assistant' ORDER BY pos DESC LIMIT 1
    ) last_reply
    WHERE h.final_event AND e.business_kind='chat' AND e.business_id='conv-'||$1::text
      AND e.payload->'_activity'->>'conversationId'=$1::text
      AND EXISTS(SELECT 1 FROM conversations WHERE id=$1::bigint)
      AND NOT EXISTS(SELECT 1 FROM conversation_activities WHERE conversation_id=$1::bigint
        AND kind IN ('user','result') AND created_at>=e.ts)`,
      [String(id)],
    )
  ).rows[0];
  if (!row?.preview) return { state };
  const chars = Array.from(row.preview as string);
  return { state, preview: chars.length > 4000 ? chars.slice(0, 4000).join("") + "…" : (row.preview as string) };
}
