import { createServer } from "node:http";
import { streamConversation } from "../src/api/conversation-stream.ts";
import type { ConversationsService } from "../src/domains/conversations/service.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { loadConfig } from "../src/config.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { projectActivity, startActivityProjection } from "../src/domains/activity/projector.ts";
import {
  conversationDelivery,
  deliveryState,
  projectionStatus,
  reconcileActivity,
} from "../src/domains/activity/queue.ts";

test("isolated activity delivery, ordered gap repair, restart and historical load", { timeout: 300000 }, async () => {
  const dsn = loadConfig().database.dsn;
  assert.match(new URL(dsn).pathname, /test/i);
  const schema = "projection_" + process.pid + "_" + Date.now(),
    admin = new Pool({ connectionString: dsn });
  const create = () => new Pool({ connectionString: dsn, options: "-c search_path=" + schema });
  let db = create(),
    stop = async () => {};
  const send = (runId: string, ordinal: number, type = "agent_end", conversationId = 1, extra = {}) =>
    db.query(
      "INSERT INTO business_events(business_kind,business_id,event_type,payload) VALUES('chat',$1,$2,$3) RETURNING seq",
      [
        "conv-" + conversationId,
        type,
        JSON.stringify({
          type,
          _activity: { runId, ordinal, conversationId, worker: "auto" },
          messages: [{ role: "assistant", content: runId + ordinal }],
          ...extra,
        }),
      ],
    );
  const count = async (sql: string) => Number((await db.query(sql)).rows[0].n);
  try {
    await admin.query("CREATE SCHEMA " + schema);
    await runMigrations(db);
    await db.query("INSERT INTO conversations(id,agent_key) VALUES(1,'auto'),(2,'auto')");
    const tx = await db.connect();
    try {
      await tx.query("BEGIN");
      await tx.query(
        `INSERT INTO business_events(business_kind,business_id,event_type,payload) VALUES('chat','conv-1','agent_start','{"_activity":{"runId":"rollback","ordinal":0}}')`,
      );
      assert.equal((await tx.query("SELECT 1 FROM activity_queue WHERE run_id='rollback'")).rowCount, 1);
      await tx.query("ROLLBACK");
    } finally {
      tx.release();
    }
    assert.equal(await count("SELECT count(*) n FROM activity_runs WHERE run_id='rollback'"), 0);
    await send("gap", 1);
    await send("bad", 0, "agent_end", 1, { messages: {} });
    await send("ok", 0, "agent_end", 2);
    await projectActivity(db);
    assert.equal(await deliveryState(db, "conversation", 2), null);
    assert.equal((await projectionStatus(db)).blocked_runs, 2);
    await send("gap", 0, "agent_start");
    await projectActivity(db, { runId: "gap" });
    assert.equal(await count("SELECT count(*) n FROM conversation_activities WHERE detail='gap1'"), 1);
    await send("preview", 1, "agent_end", 1, {
      messages: [
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "private" },
            { type: "text", text: "visible" },
          ],
        },
      ],
    });
    await projectActivity(db, { runId: "preview" });
    assert.deepEqual(await conversationDelivery(db, 1), { state: "delayed", preview: "visible" });
    assert.equal(await conversationDelivery(db, 2), null);
    await db.query("INSERT INTO conversation_activities(conversation_id,seq,kind) VALUES(1,1,'user')");
    assert.deepEqual(await conversationDelivery(db, 1), { state: "delayed" });
    await send("preview", 0, "agent_start");
    await projectActivity(db, { runId: "preview" });
    await db.end();
    db = create();
    // A duplicate without a receipt must remain inspectable, but the next
    // valid ordinal can still be projected exactly once.
    await send("duplicate", 0, "agent_start");
    await projectActivity(db, { runId: "duplicate" });
    await send("duplicate", 0, "agent_start");
    await send("duplicate", 1);
    await projectActivity(db, { runId: "duplicate" });
    assert.equal(await count("SELECT count(*) n FROM conversation_activities WHERE detail='duplicate1'"), 1);
    assert.equal(await count("SELECT count(*) n FROM activity_queue WHERE run_id='duplicate'"), 1);
    await send("ordered", 2);
    await send("ordered", 0, "agent_start");
    await send("ordered", 1, "agent_start");
    await Promise.all(Array.from({ length: 6 }, () => projectActivity(db, { runId: "ordered" })));
    assert.equal(await count("SELECT count(*) n FROM conversation_activities WHERE detail='ordered2'"), 1);
    await Promise.all(
      Array.from({ length: 12 }, () =>
        db.query("INSERT INTO conversation_activities(conversation_id,seq,kind) VALUES(2,1,'user')"),
      ),
    );
    assert.equal(await count("SELECT count(distinct seq) n FROM conversation_activities WHERE conversation_id=2"), 13);
    await db.query(
      "UPDATE business_events SET activity_projected=false WHERE payload->'_activity'->>'runId'='ordered'",
    );
    const wide = process.env.ACTIVITY_WIDE === "1";
    const large = wide || process.env.ACTIVITY_LOAD === "1",
      backlog = large ? 50000 : 300;
    // Simulate pre-migration rows in this isolated schema only.
    await db.query("ALTER TABLE business_events DISABLE TRIGGER capture_activity_queue");
    // Optional multi-GB fixture. Keep large JSON out of line without compression.
    if (wide) await db.query("ALTER TABLE business_events ALTER COLUMN payload SET STORAGE EXTERNAL");
    if (large)
      await db.query(
        "INSERT INTO business_events(business_kind,business_id,event_type,payload) SELECT 'task','fixture','other','{}' FROM generate_series(1,2000000)",
      );
    await db.query(
      `INSERT INTO business_events(business_kind,business_id,event_type,payload)
    SELECT 'chat','old','agent_start',jsonb_build_object('type','agent_start','_activity',jsonb_build_object('runId','old','ordinal',i,'conversationId',1,'worker','auto'),'body',repeat(md5(i::text),$2::int))
    FROM generate_series(0,$1::int-1) i`,
      [backlog, wide ? 3000 : 128],
    );
    await db.query("ALTER TABLE business_events ENABLE TRIGGER capture_activity_queue");
    await db.query(
      "UPDATE activity_repair SET ceiling=(SELECT max(seq) FROM business_events),cursor_seq=0,finished_at=NULL",
    );
    await db.query("ANALYZE business_events");
    // Resume reconciliation on a new pool with the production query timeout.
    await reconcileActivity(db);
    await db.end();
    db = new Pool({connectionString:dsn, options:"-c search_path="+schema, statement_timeout:5000, lock_timeout:1000});
    while (await reconcileActivity(db)) {}
    assert.equal(await count("SELECT count(*) n FROM activity_queue WHERE run_id='old'"), backlog);
    assert.equal(await count("SELECT count(*) n FROM conversation_activities WHERE detail='ordered2'"), 1);
    assert.equal(
      await count(
        "SELECT count(*) n FROM business_events WHERE NOT activity_projected AND payload->'_activity'->>'runId'='ordered'",
      ),
      0,
    );
    const status = await projectionStatus(db);
    assert.ok(status.pending >= backlog);
    if (wide) assert.ok(status.event_bytes > 4500000000);
    const start = performance.now();
    await send("fresh", 0, "agent_end", 2);
    assert.ok(await deliveryState(db, "conversation", 2));
    stop = startActivityProjection(db);
    while ((await count("SELECT count(*) n FROM conversation_activities WHERE detail='fresh0'")) === 0) {
      assert.ok(performance.now() - start < 5000);
      await new Promise((r) => setTimeout(r, 10));
    }
    const elapsed = Math.round(performance.now() - start);
    console.log({ backlog, otherEvents: large ? 2000000 : 0, eventBytes: status.event_bytes, liveDeliveryMs: elapsed });
    assert.ok(elapsed < 1000);
    await db.query(
      "INSERT INTO explorations(id,goal) VALUES(1,'chat');INSERT INTO tasks(id,exploration_id,name,goal) VALUES(1,1,'chat','chat')",
    );
    const samples: number[] = [];
    for (let i = 0; i < 10; i++) {
      const begin = performance.now(),
        runId = "team-" + i;
      await db.query(
        "INSERT INTO business_events(business_kind,business_id,event_type,payload) VALUES('task','1','agent_end',$1)",
        [
          JSON.stringify({
            type: "agent_end",
            _activity: { runId, ordinal: 0, taskId: 1, worker: "mainagent" },
            messages: [{ role: "assistant", content: runId }],
          }),
        ],
      );
      while ((await count("SELECT count(*) n FROM activity WHERE kind='result'")) < i + 1) {
        assert.ok(performance.now() - begin < 5000, "team reply delivered");
        await new Promise((r) => setTimeout(r, 10));
      }
      samples.push(Math.round(performance.now() - begin));
    }
    assert.equal(await deliveryState(db, "task", 1), null);
    assert.equal(await count("SELECT count(distinct detail) n FROM activity WHERE kind='result'"), 10);
    console.log({ teamDeliveryMs: samples });
    assert.ok(Math.max(...samples) < 1000);
    while ((await count("SELECT count(*) n FROM pi_activity_capture WHERE run_id='old' AND next_ordinal>0")) === 0) {
      assert.ok(performance.now() - start < 20000, "history makes progress");
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(await count("SELECT count(*) n FROM activity_queue WHERE run_id='bad'"), 1);
  } finally {
    await stop();
    await db.end();
    await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await admin.end();
  }
});

test("idle model keeps SSE open through delayed preview and final delivery without moving the preview cursor", async () => {
  let reads = 0;
  const service = {
    isRunning: () => false,
    delivery: async () => (reads < 2 ? { state: "delayed", preview: "temporary" } : null),
    messages: async (_id: number, cursor: number) => {
      reads++;
      if (reads === 2) {
        assert.equal(cursor, 7);
        return { items: [{ kind: "result", seq: 8 }], cursor: 8 };
      }
      return { items: [], cursor };
    },
  } as unknown as ConversationsService;
  const server = createServer(
    (req, res) =>
      void streamConversation(req, res, service, 1, new URL(req.url!, "http://localhost")).catch((e) => res.destroy(e)),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch("http://127.0.0.1:" + address.port + "/?after=7", {
      signal: AbortSignal.timeout(5000),
    });
    const frames = (await response.text())
      .split("\n")
      .filter((s) => s.startsWith("data: "))
      .map((s) => JSON.parse(s.slice(6)));
    assert.deepEqual(
      frames.map((f) => [f.cursor, f.running, f.delivery?.preview, f.items.length]),
      [
        [7, false, "temporary", 0],
        [8, false, undefined, 1],
        [8, false, undefined, 0],
      ],
    );
    assert.equal(frames.at(-1).delivery, null);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
