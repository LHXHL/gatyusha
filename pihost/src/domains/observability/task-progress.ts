import type {Pool} from 'pg';

export type ProgressWindow='all'|'30m';
export const progressStateKeys=['accepted','legacy_done','running','open','paused','partial','budget_limited','blocked','stopped','other'] as const;
export type ProgressState=typeof progressStateKeys[number];
export interface ProgressCounts {
  model_calls:number;tool_calls:number;finished_tools:number;executed_tools:number;tool_errors:number;registered_findings:number;
  input_tokens:number;output_tokens:number;cache_read_tokens:number;cache_write_tokens:number;
}
export interface ProgressBucket extends ProgressCounts {start:string;end:string}
export interface ProgressModel {model:string;calls:number;input_tokens:number;output_tokens:number;cache_read_tokens:number;cache_write_tokens:number}
export interface ProgressMilestone {kind:string;id:string;at:string}
export interface TaskProgressReport {
  format:'gatyusha-task-progress';version:1;captured_at:string;
  task:{id:string;status:string;paused:boolean;archived:boolean;created_at:string;first_run_at:string|null;completed_at:string|null};
  window:{key:ProgressWindow;start:string;end:string;end_basis:'completed_at'|'updated_at_legacy'|'captured_at';bucket_seconds:number;limit:120;end_exclusive:true};
  history_available:boolean;summary:ProgressCounts|null;buckets:ProgressBucket[];
  states:{key:ProgressState;count:number}[];models:ProgressModel[];milestones:ProgressMilestone[];has_activity:boolean;
  interpretation:{model_scope:string;tool_scope:string;tool_bucket:string;finding_counts:string;states_scope:string;milestones_limit:number;history:string;time_range:string};
}

export class TaskProgressQueryError extends Error {}
const maxTaskId=(1n<<63n)-1n;
const countKeys=['model_calls','tool_calls','finished_tools','executed_tools','tool_errors','registered_findings','input_tokens','output_tokens','cache_read_tokens','cache_write_tokens'] as const;
const emptyCounts=():ProgressCounts=>Object.fromEntries(countKeys.map(key=>[key,0])) as unknown as ProgressCounts;
const numericCounts=(row:Record<string,unknown>):ProgressCounts=>Object.fromEntries(countKeys.map(key=>[key,Number(row[key]??0)])) as unknown as ProgressCounts;
const iso=(date:Date|string):string=>date instanceof Date?date.toISOString():new Date(date).toISOString();
const instantSQL=(expression:string)=>`to_char((${expression}) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const activeIntents="n.kind='intent' AND n.delete_reason IS NULL AND n.assessment_state='active'";

// Completion receipts describe unfinished work more accurately than legacy state='done'.
// Prefer the host completion result to the Worker submission when they disagree.
const intentStateSQL=`CASE
  WHEN n.state IN('open','running','paused') THEN CASE
    WHEN n.state='paused' OR (n.state='running' AND $2::boolean) THEN 'paused'
    WHEN n.state='running' THEN 'running' ELSE 'open' END
  WHEN COALESCE(n.payload#>>'{worker_completion,outcome}',n.payload#>>'{worker_result,outcome}')='budget_limited'
    OR n.blocked_reason IN('worker_time_budget','worker_turn_budget') THEN 'budget_limited'
  WHEN COALESCE(n.payload#>>'{worker_completion,outcome}',n.payload#>>'{worker_result,outcome}') IN('partial','incomplete')
    OR n.blocked_reason='worker_partial' THEN 'partial'
  WHEN n.state IN('blocked','exhausted','failed')
    OR COALESCE(n.payload#>>'{worker_completion,outcome}',n.payload#>>'{worker_result,outcome}')='blocked' THEN 'blocked'
  WHEN n.state='done' AND COALESCE(n.payload#>>'{worker_completion,outcome}',n.payload#>>'{worker_result,outcome}')='complete' THEN 'accepted'
  WHEN n.state='done' THEN 'legacy_done'
  WHEN n.state IN('stopped','cancel') THEN 'stopped'
  ELSE 'other' END`;

/** Read-only, whole-history aggregation. No prompts, bodies or tool arguments leave this report. */
export class TaskProgress {
  constructor(readonly pool:Pool){}
  async report(taskId:string,window:ProgressWindow='all'):Promise<TaskProgressReport|null>{
    if(!/^[1-9]\d*$/.test(taskId)||BigInt(taskId)>maxTaskId)throw new TaskProgressQueryError('invalid task id');
    if(window!=='all'&&window!=='30m')throw new TaskProgressQueryError('invalid window');
    const c=await this.pool.connect();
    try{
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await c.query("SET LOCAL statement_timeout='10s'");
      const task=(await c.query(`SELECT id::text,status,paused,archived,created_at,first_run_at,completed_at,
        ${instantSQL('transaction_timestamp()')} AS captured_at,
        ${instantSQL("CASE WHEN status IN('done','failed','timeout') THEN LEAST(COALESCE(completed_at,updated_at),transaction_timestamp()) ELSE transaction_timestamp() END")} AS range_end,
        CASE WHEN status NOT IN('done','failed','timeout') THEN 'captured_at' WHEN completed_at IS NOT NULL THEN 'completed_at' ELSE 'updated_at_legacy' END AS end_basis,
        created_at::text AS range_created
        FROM tasks WHERE id=$1 AND deleted_at IS NULL`,[taskId])).rows[0];
      if(!task){await c.query('COMMIT');return null;}
      const range=(await c.query(`WITH bounds AS (SELECT LEAST($2::timestamptz,CASE WHEN $3='30m'
        THEN GREATEST($1::timestamptz,$2::timestamptz-interval '30 minutes') ELSE $1::timestamptz END) AS start_at,$2::timestamptz AS end_at)
        SELECT ${instantSQL('start_at')} AS start,extract(epoch FROM (end_at-start_at))::float8 AS seconds FROM bounds`,[task.range_created,task.range_end,window])).rows[0];
      const seconds=Number(range.seconds),steps=[60,300,900,3600,21600,86400,604800,2592000,31536000];
      const bucketSeconds=steps.find(step=>Math.ceil(seconds/step)<=120)??Math.max(60,Math.ceil(seconds/120));
      const bucketCount=Math.min(120,Math.ceil(seconds/bucketSeconds));
      const stateRows=(await c.query(`SELECT ${intentStateSQL} AS key,count(*)::text AS count
        FROM exploration_nodes n WHERE n.task_id=$1 AND ${activeIntents} GROUP BY 1`,[taskId,Boolean(task.paused)])).rows;
      const states=progressStateKeys.map(key=>({key,count:Number(stateRows.find(row=>row.key===key)?.count??0)}));
      let summary:ProgressCounts|null=task.archived?null:emptyCounts(),buckets:ProgressBucket[]=[],models:ProgressModel[]=[],milestones:ProgressMilestone[]=[];
      if(!task.archived&&bucketCount>0){
        const params=[taskId,range.start,task.range_end,bucketSeconds,bucketCount,`task-${taskId}`,`task-${taskId}-intent-%`,task.captured_at];
        const rows=(await c.query(`WITH bounds AS (SELECT $2::timestamptz AS start_at,$3::timestamptz AS end_at,$4::double precision AS seconds),
          activity AS (
            SELECT floor(extract(epoch FROM (u.ts-b.start_at))/b.seconds)::integer AS bucket,
              count(*) AS model_calls,0::bigint AS tool_calls,0::bigint AS finished_tools,0::bigint AS executed_tools,0::bigint AS tool_errors,0::bigint AS registered_findings,
              COALESCE(sum(u.input_tokens),0) AS input_tokens,COALESCE(sum(u.output_tokens),0) AS output_tokens,
              COALESCE(sum(u.cache_read),0) AS cache_read_tokens,COALESCE(sum(u.cache_write),0) AS cache_write_tokens
            FROM llm_usage u CROSS JOIN bounds b WHERE u.task_id=$1 AND u.ts>=b.start_at AND u.ts<b.end_at GROUP BY 1
            UNION ALL
            SELECT floor(extract(epoch FROM (t.ts-b.start_at))/b.seconds)::integer,0,count(*),
              count(*) FILTER(WHERE t.finished_at IS NOT NULL AND t.finished_at<=$8::timestamptz),
              count(*) FILTER(WHERE t.execution_ms IS NOT NULL),count(*) FILTER(WHERE t.is_error),0,0,0,0,0
            FROM tool_calls t CROSS JOIN bounds b WHERE (t.business_id=$6 OR t.business_id LIKE $7) AND t.ts>=b.start_at AND t.ts<b.end_at GROUP BY 1
            UNION ALL
            SELECT floor(extract(epoch FROM (f.created_at-b.start_at))/b.seconds)::integer,0,0,0,0,0,count(*),0,0,0,0
            FROM findings f CROSS JOIN bounds b WHERE f.task_id=$1::bigint AND f.created_at>=b.start_at AND f.created_at<b.end_at GROUP BY 1
          ), totals AS (SELECT bucket,${countKeys.map(key=>`sum(${key}) AS ${key}`).join(',')} FROM activity GROUP BY bucket)
          SELECT ${instantSQL("b.start_at+make_interval(secs=>g.bucket*b.seconds)")} AS start,
            ${instantSQL("LEAST(b.end_at,b.start_at+make_interval(secs=>(g.bucket+1)*b.seconds))")} AS end,
            ${countKeys.map(key=>`COALESCE(t.${key},0)::text AS ${key}`).join(',')}
          FROM bounds b CROSS JOIN generate_series(0,$5::integer-1) AS g(bucket) LEFT JOIN totals t ON t.bucket=g.bucket ORDER BY g.bucket`,params)).rows;
        const counts:ProgressCounts=rows.reduce((total,row)=>{for(const key of countKeys)total[key]+=Number(row[key]);return total;},emptyCounts());
        summary=counts;
        if(counts.model_calls+counts.tool_calls+counts.registered_findings>0)buckets=rows.map(row=>({start:row.start,end:row.end,...numericCounts(row)}));
        models=(await c.query(`SELECT model,count(*)::text AS calls,COALESCE(sum(input_tokens),0)::text AS input_tokens,
          COALESCE(sum(output_tokens),0)::text AS output_tokens,COALESCE(sum(cache_read),0)::text AS cache_read_tokens,COALESCE(sum(cache_write),0)::text AS cache_write_tokens
          FROM llm_usage WHERE task_id=$1 AND ts>=$2::timestamptz AND ts<$3::timestamptz GROUP BY model ORDER BY count(*) DESC,model`,[taskId,range.start,task.range_end])).rows.map(row=>({model:String(row.model),calls:Number(row.calls),input_tokens:Number(row.input_tokens),output_tokens:Number(row.output_tokens),cache_read_tokens:Number(row.cache_read_tokens),cache_write_tokens:Number(row.cache_write_tokens)}));
        // Recent milestones are a bounded navigation aid; trend totals above are never sampled.
        milestones=(await c.query(`WITH intent_states AS (SELECT n.id,n.completed_at,${intentStateSQL} AS key
          FROM exploration_nodes n WHERE n.task_id=$1 AND ${activeIntents} AND n.completed_at>=$3::timestamptz AND n.completed_at<$4::timestamptz),
          recent AS (
            SELECT 'finding_registered'::text AS kind,id,created_at AS at FROM findings WHERE task_id=$1 AND created_at>=$3::timestamptz AND created_at<$4::timestamptz
            UNION ALL SELECT CASE key WHEN 'accepted' THEN 'intent_accepted' WHEN 'partial' THEN 'intent_partial' WHEN 'budget_limited' THEN 'intent_budget_limited'
              WHEN 'blocked' THEN 'intent_blocked' ELSE 'intent_completed' END,id,completed_at FROM intent_states WHERE key IN('accepted','legacy_done','partial','budget_limited','blocked')
          ) SELECT kind,id::text,${instantSQL('at')} AS at FROM recent ORDER BY at DESC,id DESC LIMIT 8`,[taskId,Boolean(task.paused),range.start,task.range_end])).rows;
      }
      await c.query('COMMIT');
      return {format:'gatyusha-task-progress',version:1,captured_at:task.captured_at,
        task:{id:task.id,status:task.status,paused:Boolean(task.paused),archived:Boolean(task.archived),created_at:iso(task.created_at),first_run_at:task.first_run_at?iso(task.first_run_at):null,completed_at:task.completed_at?iso(task.completed_at):null},
        window:{key:window,start:range.start,end:task.range_end,end_basis:task.end_basis,bucket_seconds:bucketSeconds,limit:120,end_exclusive:true},
        history_available:!task.archived,summary,buckets,states,models,milestones,has_activity:!!summary&&(summary.model_calls+summary.tool_calls+summary.registered_findings>0),
        interpretation:{model_scope:'llm_usage.task_id: explicitly attributed calls only',tool_scope:'business_id exactly task-N or task-N-intent-*',
          tool_bucket:'Calls are bucketed by ts; finished_tools, executed_tools and tool_errors describe those calls at the captured snapshot. Preflight rejection is not execution.',
          finding_counts:'Registration rows by findings.created_at; neither independent findings nor verified outcomes.',states_scope:'Current active, nondeleted intent snapshot for the whole task; explicit unfinished receipts override legacy done.',
          milestones_limit:8,history:task.archived?'Archived task logs are not expanded; historical counts are unavailable.':'Full retained, task-attributed source rows within [start,end); zero buckets are included only when real activity exists.',
          time_range:'All sources use [start,end). Terminal tasks end at completed_at, with a fixed updated_at fallback for legacy rows without it; live and paused tasks end at the captured snapshot. Future timestamps are excluded.'}};
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
}
