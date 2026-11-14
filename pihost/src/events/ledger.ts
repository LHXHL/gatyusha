/**
 * B07 事件账本（含死信补写，评审第二轮加固）：
 * - DB 写入失败 → 事件带 event_uid 落本地 DLQ 文件。
 * - backfillDeadLetters 用「原子 rename 取走再回补」防止并发追加与清空互相覆盖：
 *   先把 DLQ rename 成 .pending（此后新死信追加到新文件），全部入库成功后删除
 *   .pending；入库失败则把内容追加回 DLQ，下一轮重试。event_uid 唯一索引保证
 *   补写幂等（ON CONFLICT DO NOTHING）。
 * - startBackfillLoop：服务运行期定时补写（DB 恢复后死信自动入库）。
 */
import { appendFile, mkdir, readFile, readdir, rename, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

export interface LedgerRow {
  business_kind: string;
  business_id: string;
  event_type: string;
  payload: unknown;
}

export interface DeadLetter extends LedgerRow {
  event_uid: string;
  ts: string;
}

// Match JSON escapes as units so a literal "\u0000" remains ordinary text.
// Serializing first preserves Date, Buffer and custom toJSON behavior.
function postgresJson(value: unknown): string {
  return JSON.stringify(value).replace(/\\(?:u0000|.)/g, escape =>
    escape === "\\u0000" ? "\\ufffd" : escape,
  );
}

function postgresText(value: string): string {
  return value.replaceAll("\0", "\uFFFD");
}

/** 返回 true=已持久化；false=进 DLQ（可补写） */
export async function appendEvent(pool: Pool, dlqPath: string, row: LedgerRow): Promise<boolean> {
  return appendEvents(pool,dlqPath,[row]);
}

/** One ordered SQL insert; each event keeps its own replay/dedup identity. */
export async function appendEvents(pool:Pool,dlqPath:string,rows:LedgerRow[]):Promise<boolean>{
  if(!rows.length)return true;
  const dead:DeadLetter[]=rows.map(row=>({...row,event_uid:randomUUID(),ts:new Date().toISOString()}));
  try {
    await pool.query(
      `INSERT INTO business_events (business_kind,business_id,event_type,payload,event_uid,ts)
       SELECT e->>'business_kind',e->>'business_id',e->>'event_type',COALESCE(e->'payload','{}'::jsonb),e->>'event_uid',(e->>'ts')::timestamptz
       FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(e,ord)
       ORDER BY x.ord ON CONFLICT(event_uid) DO NOTHING`,
      [postgresJson(dead)],
    );
    return true;
  } catch (err) {
    console.error(`[ledger] DB 写入失败，落 DLQ（${rows.length} events）:`, err);
    try {
      await mkdir(path.dirname(dlqPath), { recursive: true });
      await appendFile(dlqPath, dead.map(postgresJson).join('\n')+'\n');
    } catch (dlqErr) {
      throw new Error(`[ledger] DLQ 写入也失败: ${dlqErr}`);
    }
    return false;
  }
}

/** 幂等补写 DLQ；返回补写条数。rename 取走防并发覆盖。 */
export async function backfillDeadLetters(pool: Pool, dlqPath: string): Promise<number> {
  // A crash after rename leaves .pending; include these on every retry. Keep a
  // failed file intact instead of append+unlink, which loses it if append fails.
  const prefix=path.basename(dlqPath)+'.';
  const pending=(await readdir(path.dirname(dlqPath)).catch(err=>{if(err.code==='ENOENT')return [];throw err;})).filter(f=>f.startsWith(prefix)&&f.endsWith('.pending')).map(f=>path.join(path.dirname(dlqPath),f));
  if(existsSync(dlqPath)){
    const moved=`${dlqPath}.${randomUUID()}.pending`;
    try{await rename(dlqPath,moved);pending.push(moved);}catch(err){if((err as NodeJS.ErrnoException).code!=='ENOENT')throw err;}
  }
  let n = 0;
  for(const pendingPath of pending){
    let raw:string;try{raw=await readFile(pendingPath,'utf8');}catch(err){if((err as NodeJS.ErrnoException).code==='ENOENT')continue;throw err;}
    const lines=raw.split('\n').filter(l=>l.trim());
    for (const line of lines) {
      const dead = JSON.parse(line) as DeadLetter;
      const r = await pool.query(
        `INSERT INTO business_events (business_kind, business_id, event_type, payload, event_uid, ts)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_uid) DO NOTHING`,
        [
          postgresText(dead.business_kind), postgresText(dead.business_id),
          postgresText(dead.event_type), postgresJson(dead.payload ?? {}),
          postgresText(dead.event_uid), dead.ts,
        ],
      );
      n += r.rowCount ?? 0;
    }
    await unlink(pendingPath).catch(err=>{if(err.code!=='ENOENT')throw err;});
  }
  return n;
}

/** 运行期定时补写（DB 恢复后死信自动入库）；返回停止函数。 */
export function startBackfillLoop(pool: Pool, dlqPath: string, intervalMs = 60_000): () => void {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      const n = await backfillDeadLetters(pool, dlqPath);
      if (n > 0) console.log(`[ledger] 死信补写 ${n} 条`);
    } catch (err) {
      console.error("[ledger] 补写暂不可用（DB 未恢复？）:", err);
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
