import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {AuthService} from '../src/auth/service.ts';
import {routeRequest} from '../src/api/server.ts';
import {TaskProgress} from '../src/domains/observability/task-progress.ts';
import {TrafficStore} from '../src/domains/traffic/store.ts';

// This suite never uses the application database or any external model/target.
const config=loadConfig();
assert.match(decodeURIComponent(new URL(config.database.dsn).pathname).slice(1),/test/i,'requires an isolated database with test in its name');
const schema=`gatyusha_task_progress_${process.pid}_${Date.now()}`;
const admin=new Pool({connectionString:config.database.dsn});
const pool=new Pool({connectionString:config.database.dsn,options:`-c search_path=${schema}`});
const root=await mkdtemp(path.join(tmpdir(),'gatyusha-task-progress-'));
after(async()=>{
  await pool.end();
  try{await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);}finally{await admin.end();await rm(root,{recursive:true,force:true});}
});
await admin.query(`CREATE SCHEMA ${schema}`);
await runMigrations(pool);
const progress=new TaskProgress(pool);
const start='2026-12-01T00:00:00.000Z',end='2026-12-01T01:00:00.000Z';
const privateMarker='TASK_PROGRESS_PRIVATE_PAYLOAD_DO_NOT_RETURN';
const counters=['model_calls','tool_calls','finished_tools','executed_tools','tool_errors','registered_findings','input_tokens','output_tokens','cache_read_tokens','cache_write_tokens'] as const;

async function task(options:{start?:string;end?:string|null;status?:string;archived?:boolean}={}){
  const created=options.start??start,completed=options.end===undefined?end:options.end;
  return String((await pool.query(`INSERT INTO tasks(name,goal,status,created_at,first_run_at,completed_at,updated_at,archived)
    VALUES('local progress fixture',$1,$2,$3,$3,$4,$3,$5) RETURNING id::text`,
    [privateMarker,options.status??(completed?'done':'running'),created,completed,options.archived??false])).rows[0].id);
}

async function usage(id:string,at:string,tokens=1){
  await pool.query(`INSERT INTO llm_usage(task_id,ts,model,input_tokens,output_tokens,status)
    VALUES($1,$2,'local-fixture',$3,1,'ok')`,[id,at,tokens]);
}

function iso(value:string){return new Date(value).toISOString();}
async function activeReport(id:string,window:'all'|'30m'='all'){
  const report=await progress.report(id,window);
  assert.ok(report);assert.equal(report.history_available,true);assert.ok(report.summary);
  return {...report,summary:report.summary};
}
function assertBucketTotals(report:Awaited<ReturnType<typeof activeReport>>){
  assert.ok(report.buckets.length<=120);
  assert.equal(report.window.limit,120);
  assert.equal(report.window.end_exclusive,true);
  for(const field of counters)assert.equal(report.buckets.reduce((sum,bucket)=>sum+bucket[field],0),report.summary[field],`${field} buckets must equal the window total`);
  for(let n=0;n<report.buckets.length;n++){
    const bucket=report.buckets[n]!;
    assert.ok(Date.parse(bucket.end)>Date.parse(bucket.start));
    if(n)assert.equal(iso(report.buckets[n-1]!.end),iso(bucket.start),'buckets must be contiguous');
  }
  if(report.buckets.length){
    assert.equal(iso(report.buckets[0]!.start),iso(report.window.start));
    assert.equal(iso(report.buckets.at(-1)!.end),iso(report.window.end));
  }
}

test('all progress aggregates over 500 model calls, tool calls and findings without response pagination',async()=>{
  const id=await task();
  // Two unequal groups make the expected totals independent of bucket selection.
  await pool.query(`INSERT INTO llm_usage(task_id,ts,model,input_tokens,output_tokens,cache_read,cache_write,status)
    SELECT $1,$2::timestamptz+CASE WHEN n<=120 THEN interval '1 second' ELSE interval '45 minutes' END,
      CASE WHEN n<=120 THEN 'local-a' ELSE 'local-b' END,
      CASE WHEN n<=120 THEN 10 ELSE 20 END,CASE WHEN n<=120 THEN 2 ELSE 4 END,
      CASE WHEN n<=120 THEN 3 ELSE 5 END,CASE WHEN n<=120 THEN 4 ELSE 6 END,'ok'
    FROM generate_series(1,601) n`,[id,start]);
  await pool.query(`INSERT INTO tool_calls(business_kind,business_id,tool_key,ts,params,result,execution_ms,finished_at,is_error)
    SELECT 'worker',CASE WHEN n=1 THEN $1 ELSE $1||'-intent-1' END,'local-fixture',
      $2::timestamptz+CASE WHEN n<=251 THEN interval '20 minutes' ELSE interval '45 minutes' END,
      jsonb_build_object('args',$3::text),jsonb_build_object('output',$3::text),
      CASE WHEN n<=3 THEN NULL ELSE 0 END,
      CASE WHEN n<=500 THEN $2::timestamptz+interval '46 minutes' ELSE NULL END,n<=7
    FROM generate_series(1,503) n`,[`task-${id}`,start,privateMarker]);
  await pool.query(`INSERT INTO findings(task_id,name,detail,evidence,created_at)
    SELECT $1,$3,$3,$3,$2::timestamptz+CASE WHEN n<=200 THEN interval '20 minutes' ELSE interval '45 minutes' END
    FROM generate_series(1,501) n`,[id,start,privateMarker]);
  // A body recording is deliberately unrelated to the usage total and must not leak.
  await pool.query('INSERT INTO llm_records(task_id,request_text,response_text,raw_request,raw_response) VALUES($1,$2,$2,$2,$2)',[id,privateMarker]);
  // Same textual prefix is a different task. Other business-id families are not task execution.
  await usage(`${id}0`,'2026-12-01T00:45:00.000Z',900000);
  await pool.query(`INSERT INTO tool_calls(business_kind,business_id,tool_key,ts,execution_ms)
    SELECT 'worker',business_id,'foreign',$2,900000 FROM unnest($1::text[]) business_id`,
    [[`task-${id}0-intent-1`,`task-${id}-other`,`task-${id}-intentional-1`],'2026-12-01T00:45:00.000Z']);

  const report=await activeReport(id);
  assert.deepEqual(report.summary,{model_calls:601,tool_calls:503,finished_tools:500,executed_tools:500,tool_errors:7,registered_findings:501,
    input_tokens:10820,output_tokens:2164,cache_read_tokens:2765,cache_write_tokens:3366});
  assert.equal(report.has_activity,true);
  assertBucketTotals(report);
  assert.deepEqual(Object.fromEntries(report.models.map(model=>[model.model,model.calls])),{'local-a':120,'local-b':481});
  assert.equal(report.models.reduce((sum,model)=>sum+model.input_tokens,0),10820);
  assert.equal(report.models.reduce((sum,model)=>sum+model.output_tokens,0),2164);
  assert.ok(!JSON.stringify(report).includes(privateMarker),'aggregate response must not include goals, prompts, arguments, outputs or evidence');
  for(const milestone of report.milestones)assert.deepEqual(Object.keys(milestone).sort(),['at','id','kind']);

  const recent=await activeReport(id,'30m');
  assert.deepEqual(recent.summary,{model_calls:481,tool_calls:252,finished_tools:249,executed_tools:252,tool_errors:0,registered_findings:301,
    input_tokens:9620,output_tokens:1924,cache_read_tokens:2405,cache_write_tokens:2886});
  assertBucketTotals(recent);
});

test('windows use half-open boundaries, preserve zero buckets and stop at task completion',async()=>{
  const id=await task();
  const rows:[string,number][]=[
    ['2026-11-30T23:59:59.999Z',90],[start,10],['2026-12-01T00:00:59.999Z',20],['2026-12-01T00:01:00.000Z',30],
    ['2026-12-01T00:29:59.999Z',40],['2026-12-01T00:30:00.000Z',50],['2026-12-01T00:59:59.999Z',60],
    [end,100],['2100-01-01T00:00:00.000Z',110],
  ];
  for(const [at,tokens] of rows)await usage(id,at,tokens);
  await pool.query(`INSERT INTO tool_calls(business_kind,business_id,tool_key,ts)
    VALUES('worker',$1,'local',$2),('worker',$1,'local',$3)`,[`task-${id}`,'2026-12-01T00:30:00.000Z',end]);
  await pool.query(`INSERT INTO findings(task_id,name,created_at) VALUES($1,'local',$2),($1,'outside-window',$3)`,[id,'2026-12-01T00:30:00.000Z',end]);
  const report=await activeReport(id);
  assert.equal(iso(report.window.start),start);assert.equal(iso(report.window.end),end);
  assert.equal(report.window.end_basis,'completed_at');
  assert.equal(report.window.bucket_seconds,60);assert.equal(report.buckets.length,60);
  assert.equal(report.summary.model_calls,6);assert.equal(report.summary.input_tokens,210);
  assert.equal(report.summary.tool_calls,1);assert.equal(report.summary.registered_findings,1);
  assert.equal(report.buckets[0]!.model_calls,2);assert.equal(report.buckets[0]!.input_tokens,30);
  assert.equal(report.buckets[1]!.model_calls,1);assert.equal(report.buckets[1]!.input_tokens,30);
  for(const field of counters)assert.equal(report.buckets[2]![field],0,`empty minute ${field}`);
  assertBucketTotals(report);
  const recent=await activeReport(id,'30m');
  assert.equal(iso(recent.window.start),'2026-12-01T00:30:00.000Z');
  assert.equal(recent.summary.model_calls,2);assert.equal(recent.summary.input_tokens,110);
  assertBucketTotals(recent);
  await pool.query("UPDATE tasks SET updated_at=completed_at+interval '3 days' WHERE id=$1",[id]);
  assert.equal(iso((await progress.report(id))!.window.end),end,'later administrative updates must not extend a completed task');
});

test('legacy terminal tasks without completed_at use a fixed updated_at end',async()=>{
  const id=await task({end:null,status:'done'});
  await pool.query('UPDATE tasks SET updated_at=$2 WHERE id=$1',[id,end]);
  await usage(id,'2026-12-01T00:10:00.000Z',7);await usage(id,'2026-12-01T01:10:00.000Z',999);
  const report=await activeReport(id);
  assert.equal(report.window.end_basis,'updated_at_legacy');assert.equal(iso(report.window.end),end);
  assert.equal(report.summary.model_calls,1);assert.equal(report.summary.input_tokens,7);assertBucketTotals(report);
  const repeated=await activeReport(id);
  assert.equal(repeated.window.end,report.window.end);assert.deepEqual(repeated.summary,report.summary);
});

test('sub-millisecond SQL window boundaries do not round records into a neighboring window',async()=>{
  const preciseStart='2026-12-01T00:00:00.000001Z',preciseEnd='2026-12-01T00:01:00.000001Z';
  const id=await task({start:preciseStart,end:preciseEnd});
  await usage(id,'2026-12-01T00:00:00.000000Z',100);
  await usage(id,preciseStart,2);await usage(id,'2026-12-01T00:01:00.000000Z',3);await usage(id,preciseEnd,100);
  const report=await activeReport(id);
  assert.equal(report.window.start,preciseStart);assert.equal(report.window.end,preciseEnd);
  assert.equal(report.summary.model_calls,2);assert.equal(report.summary.input_tokens,5);assertBucketTotals(report);
});

test('long task history uses no more than 120 contiguous buckets and retains all activity',async()=>{
  const longStart='2025-01-01T00:00:00.000Z',longEnd='2026-02-05T00:00:00.000Z',id=await task({start:longStart,end:longEnd});
  await usage(id,'2025-01-01T00:00:00.001Z',7);await usage(id,'2025-07-01T00:00:00.000Z',11);await usage(id,'2026-02-04T23:59:59.999Z',13);
  const report=await activeReport(id);
  assert.equal(report.summary.model_calls,3);assert.equal(report.summary.input_tokens,31);
  assert.equal(iso(report.window.start),longStart);assert.equal(iso(report.window.end),longEnd);
  assert.ok(report.window.bucket_seconds>60);assertBucketTotals(report);
});

test('empty and future-only tasks report zero activity, including legacy unmeasured calls honestly',async()=>{
  const id=await task({end:null,status:'created'});
  await usage(id,'2100-01-01T00:00:00.000Z',999);
  await pool.query("INSERT INTO tool_calls(business_kind,business_id,tool_key,ts) VALUES('worker',$1,'future','2100-01-01')",[`task-${id}`]);
  await pool.query("INSERT INTO findings(task_id,name,created_at) VALUES($1,'future','2100-01-01')",[id]);
  const empty=await activeReport(id);
  assert.equal(empty.has_activity,false);for(const field of counters)assert.equal(empty.summary[field],0);
  assert.equal(empty.models.length,0);assertBucketTotals(empty);
  assert.ok(Date.parse(empty.window.end)<=Date.parse(empty.captured_at));
  // Recording-disabled/old rows still represent calls even without duration telemetry.
  await usage(id,'2026-12-01T00:10:00.000Z',3);
  await pool.query("INSERT INTO tool_calls(business_kind,business_id,tool_key,ts) VALUES('worker',$1,'unmeasured','2026-12-01T00:10:00Z')",[`task-${id}`]);
  const legacy=await activeReport(id);
  assert.equal(legacy.has_activity,true);assert.equal(legacy.summary.model_calls,1);assert.equal(legacy.summary.tool_calls,1);
  assert.equal(legacy.summary.executed_tools,0);assert.equal(legacy.summary.finished_tools,0);assertBucketTotals(legacy);
});

test('intent state distribution separates accepted, legacy and incomplete outcomes, excluding inactive nodes',async()=>{
  const id=await task(),other=await task();
  const nodes:[string,Record<string,unknown>][]=[
    ['open',{}],['running',{}],['paused',{}],['done',{worker_completion:{outcome:'complete'}}],['done',{worker_result:{outcome:'complete'}}],
    ['done',{}],['done',{worker_completion:{outcome:'partial'}}],['done',{worker_result:{outcome:'incomplete'}}],
    ['done',{worker_result:{outcome:'budget_limited'}}],['blocked',{}],['exhausted',{}],['done',{worker_result:{outcome:'blocked'}}],['stopped',{}],['failed',{}],
    ['done',{worker_completion:{outcome:'partial'},worker_result:{outcome:'complete'}}],
  ];
  for(const [state,payload] of nodes)await pool.query('INSERT INTO exploration_nodes(task_id,kind,state,title,payload) VALUES($1,\'intent\',$2,$3,$4)',[id,state,privateMarker,JSON.stringify({...payload,secret:privateMarker})]);
  await pool.query("INSERT INTO exploration_nodes(task_id,kind,state,blocked_reason) VALUES($1,'intent','exhausted','worker_turn_budget')",[id]);
  await pool.query(`INSERT INTO exploration_nodes(task_id,kind,state,title,assessment_state,delete_reason) VALUES
    ($1,'intent','done','superseded','superseded',NULL),($1,'intent','done','review','requires_review',NULL),
    ($1,'intent','open','deleted','active','fixture removal'),($1,'fact','confirmed','fact','active',NULL),($2,'intent','open','foreign','active',NULL)`,[id,other]);
  const report=await activeReport(id),distribution=Object.fromEntries(report.states.map(state=>[state.key,state.count]));
  assert.deepEqual(distribution,{accepted:2,legacy_done:1,running:1,open:1,paused:1,partial:3,budget_limited:2,blocked:4,stopped:1,other:0});
  assert.equal(report.states.reduce((sum,state)=>sum+state.count,0),16);
  assert.ok(!JSON.stringify(report).includes(privateMarker));
  const recent=(await progress.report(id,'30m'))!;
  assert.deepEqual(recent.states,report.states,'intent distribution is a current task snapshot, not events in the chart window');
  await pool.query('UPDATE tasks SET paused=true WHERE id=$1',[id]);
  const paused=Object.fromEntries((await progress.report(id))!.states.map(state=>[state.key,state.count]));
  assert.equal(paused.running??0,0);assert.equal(paused.paused,2);
});

test('archived tasks distinguish unavailable retained history from a measured zero',async()=>{
  const id=await task({archived:true});
  await usage(id,'2026-12-01T00:10:00.000Z',3);
  await pool.query("INSERT INTO exploration_nodes(task_id,kind,state) VALUES($1,'intent','open')",[id]);
  const report=(await progress.report(id))!;
  assert.equal(report.history_available,false);assert.equal(report.summary,null);
  assert.deepEqual(report.buckets,[]);assert.deepEqual(report.models,[]);assert.deepEqual(report.milestones,[]);
  assert.equal(report.states.find(state=>state.key==='open')?.count,1);
});

test('a future creation timestamp cannot produce a reversed window or include future activity',async()=>{
  const id=await task({start:'2100-01-01T00:00:00.000Z',end:null});
  await usage(id,'2100-01-01T00:00:01.000Z',999);
  const report=await activeReport(id);
  assert.ok(Date.parse(report.window.start)<=Date.parse(report.window.end));
  assert.equal(report.summary.model_calls,0);assert.equal(report.has_activity,false);assert.deepEqual(report.buckets,[]);
});

test('progress API authenticates and rejects malformed IDs and query parameters before database casts',async()=>{
  const id=await task(),deleted=await task();
  await pool.query('UPDATE tasks SET deleted_at=now() WHERE id=$1',[deleted]);
  assert.equal(await progress.report(deleted),null);
  const auth=new AuthService(pool,path.join(root,'jwt.key')),initialized=await auth.init('local-progress-fixture-only');
  assert.equal(initialized.ok,true);if(!initialized.ok)throw new Error('fixture auth initialization failed');
  const ctx={pool,config,auth} as any;
  const server=createServer((req,res)=>void routeRequest(req,res,ctx));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/tasks/`,headers={authorization:`Bearer ${initialized.token}`};
  try{
    assert.equal((await fetch(`${base}${id}/progress`)).status,401);
    assert.equal((await fetch(`${base}${id}/progress`,{headers:{authorization:'Bearer invalid-fixture-token'}})).status,401);
    const success=await fetch(`${base}${id}/progress?window=all`,{headers});assert.equal(success.status,200);
    const result=await success.json() as any;assert.equal(result.task.id,id);assert.equal(result.traffic.available,false);
    assert.equal((await fetch(`${base}${id}/progress?window=all&token=${encodeURIComponent(initialized.token)}`)).status,200);
    assert.equal((await fetch(`${base}${id}/progress?window=30m`,{headers})).status,200);
    for(const invalid of ['0','-1','1.5','abc','01',String(2n**63n),'9'.repeat(100)])
      assert.equal((await fetch(`${base}${invalid}/progress`,{headers})).status,400,`invalid task id ${invalid}`);
    for(const query of ['window=','window=1h','window=ALL','window=all&window=30m','window=all&extra=1','extra=1'])
      assert.equal((await fetch(`${base}${id}/progress?${query}`,{headers})).status,400,`invalid query ${query}`);
    assert.equal((await fetch(`${base}9223372036854775807/progress`,{headers})).status,404);
    assert.equal((await fetch(`${base}${deleted}/progress`,{headers})).status,404);
    const store=new TrafficStore(path.join(root,'capture'));
    try{
      ctx.traffic={store};
      for(const taskId of [Number(id),Number(deleted)])store.record({url:'http://local.test/fixture',method:'GET',status:200,contentType:'text/plain',requestType:'',reqHead:privateMarker,respHead:'',reqBody:Buffer.alloc(0),respBody:Buffer.from(privateMarker),ts:Date.parse(start)/1000+1,context:{taskId,requestId:'fixture',view:'wire'}});
      const captured=await (await fetch(`${base}${id}/progress`,{headers})).json() as any;
      assert.equal(captured.traffic.available,true);assert.equal(captured.traffic.total,1);
      assert.equal(captured.traffic.counting,'capture_records');assert.equal(captured.traffic.buckets.reduce((sum:number,b:any)=>sum+b.count,0),1);
      assert.ok(!JSON.stringify(captured).includes(privateMarker));
      store.close();
      const unavailable=await fetch(`${base}${id}/progress`,{headers});assert.equal(unavailable.status,200);
      assert.equal((await unavailable.json() as any).traffic.available,false,'capture failure does not hide execution progress');
    }finally{store.close();ctx.traffic=undefined;}
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
