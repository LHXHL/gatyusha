import {plannerFacts} from './fixtures/planner-input.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Pool} from 'pg';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import path from 'node:path';
import {loadConfig} from '../src/config.ts';import {runMigrations} from '../src/db/migrate.ts';
import {TaskEngine} from '../src/domains/tasks/engine.ts';import {AgentsService} from '../src/domains/agents/service.ts';
import {AssetsService} from '../src/domains/assets/service.ts';import {FindingsService} from '../src/domains/findings/service.ts';
import {InterceptService} from '../src/domains/intercept/service.ts';import {startMockAnthropic} from './fixtures/mock-anthropic.ts';
import {resetPiRuntime} from '../src/pi/session-host.ts';

test('native Pi planner → worker negative evidence → goal resolution → covered finish; busy projector cannot block tools',async()=>{
 const base=loadConfig(),schema='gatyusha_eff_native_'+process.pid+'_'+Date.now(),admin=new Pool({connectionString:base.database.dsn});
 await admin.query('CREATE SCHEMA '+schema);const pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});await runMigrations(pool);
 const dir=await mkdtemp(path.join(tmpdir(),'gatyusha-eff-native-'));await mkdir(path.join(dir,'agent'));await writeFile(path.join(dir,'agent/models.json'),'{"providers":{}}');
 const config={...base,efficiency:{maxActiveSeconds:21600},dataDir:dir,pi:{...base.pi,agentDir:path.join(dir,'agent'),modelsPath:path.join(dir,'agent/models.json')}};
 const dlq=path.join(dir,'events.jsonl');let plannerRequests=0;
 const requests:string[]=[];
 const endpoint=createServer((req,res)=>{
  const pathname=new URL(req.url!,'http://fixture.local').pathname;requests.push(pathname);res.setHeader('content-type','text/plain');
  if(pathname==='/candidate'){res.statusCode=403;res.end('FIXTURE_NOT_EXPOSED');}
  else if(pathname==='/control'){res.statusCode=404;res.end('ABSENT_OBJECT_CONTROL');}
  else res.end('PUBLIC_BASELINE');
 });
 await new Promise<void>(resolve=>endpoint.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+(endpoint.address() as {port:number}).port;
 await pool.query("UPDATE strategic_settings SET config=jsonb_set(config,'{enabled}','false')");
 const mock=await startMockAnthropic(0,{delayMs:5,tool:body=>{
  const names=(body.tools as {name:string}[]).map(t=>t.name),messages=body.messages as any[];
  const history=messages.flatMap(message=>Array.isArray(message.content)?message.content:[]);
  const packetIndex=history.findLastIndex(block=>block.type==='text'&&String(block.text).includes('当前结构化交接包：\n'));
  const blocks=packetIndex<0?history:history.slice(packetIndex),used=blocks.filter(block=>block.type==='tool_use'),results=blocks.filter(block=>block.type==='tool_result');
  const text=(value:any):string=>typeof value==='string'?value:Array.isArray(value)?value.map(text).join('\n'):typeof value?.text==='string'?value.text:JSON.stringify(value??'');
  const read=(name:string,index=-1)=>{const call=used.filter(block=>block.name===name).at(index);return text(results.find(result=>result.tool_use_id===call?.id)?.content);};
  if(names.includes('finish_intent')){
   const facts=results.flatMap(result=>[...text(result.content).matchAll(/fact recorded: (\d+)/g)].map(match=>Number(match[1])));
   const executionIds=used.filter(block=>block.name==='http_request').flatMap(call=>[...text(results.find(result=>result.tool_use_id===call.id)?.content).matchAll(/tool_call_id=(\d+)/g)].map(match=>Number(match[1])));
   let hypothesis:any={};try{hypothesis=JSON.parse(read('list_hypotheses')).items[0]??{};}catch{/* First turn has no result yet. */}
   const observe=(role:string)=>({name:'record_fact',input:{summary:'Controlled fixture '+role,evidence:read('http_request'),confidence:'observed'}});
   return [
    {name:'list_hypotheses',input:{}},
    {name:'http_request',input:{url:origin+'/baseline'}},observe('baseline'),
    {name:'http_request',input:{url:origin+'/candidate'}},observe('candidate is not exposed'),
    {name:'http_request',input:{url:origin+'/control'}},observe('absent-object control'),
    {name:'submit_hypothesis_result',input:{hypothesis_id:Number(hypothesis.id),revision:Number(hypothesis.revision),verdict:'not_reproduced',summary:'The controlled candidate returns 403, unlike the public baseline and absent-object control',baseline_id:facts[0],proof_id:facts[1],control_id:facts[2],execution_ids:executionIds}},
    {name:'finish_intent',input:{outcome:'complete',summary:'Controlled fixture negative check completed',acceptance:'Three actual loopback requests and independent observations support the accepted negative hypothesis result',evidence_ids:facts}},
   ][used.length];
  }
  if(used.length)return undefined;
  if(names.includes('prove_goal')){
   plannerRequests++;
   const last=messages.at(-1);
   const input=last.content.filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('');
   const overview=JSON.parse(input.split('任务探索图概览：\n')[1].split('\n操作约束：')[0]);
   const fact=plannerFacts(input,overview).find((f:any)=>f.state==='confirmed'&&f.confidence==='observed'&&f.summary==='Controlled fixture candidate is not exposed');
   const review=JSON.parse(input.split('【本轮结案复审与未完成工作，不受摘要裁剪】\n')[1].split('\n')[0]);
   if(review.pending_hypotheses?.length||overview.running_intents?.length)return undefined;
   if(review.required)return {name:'confirm_completion_review',input:{token:review.token,reason:'The controlled local check is complete and no executable successor remains',evidence_ids:[fact.id],goal_reviews:review.goals.map((g:any)=>({goal_id:Number(g.id),request_quote:review.request_sources[0].text,acceptance:'The cited controlled response supports this goal outcome',evidence_ids:[fact.id],unresolved_items:[]})),dispositions:[]}};
   if(fact)return {name:'resolve_goal',input:{goal_id:overview.goals[0].id,evidence_id:fact.id,outcome:'tested_negative',reason:'Controlled local fixture has no exposed endpoint'}};
   return {name:'add_intent',input:{summary:'Check controlled fixture',test_key:'local fixture read-only coverage',hypothesis:'endpoint is exposed',stop_condition:'record negative or verified exposure'}};
  }
  return undefined;
 }});
 const profile=Number((await pool.query("INSERT INTO llm_profiles(name,format,model,base_url,api_key,is_default) VALUES('eff fixture','anthropic','mock-1',$1,'fixture',TRUE) RETURNING id",['http://127.0.0.1:'+(mock.server.address() as any).port])).rows[0].id);
 const engine=new TaskEngine(pool,config,{agents:new AgentsService(pool,dlq),assets:new AssetsService(pool,dlq),findings:new FindingsService(pool,dlq),intercept:new InterceptService(pool,dlq),settingsConsumers:{get:()=>({workers:1,taskConcurrencyEnabled:false,taskConcurrencyLimit:1,trafficCapture:false}),getRebuildCount:()=>0}});
 await engine.adaptive.seed();
 const held=await pool.connect();
 try{
  const id=Number((await pool.query("INSERT INTO tasks(name,goal,status,llm_profile_id,active_llm_profile_id) VALUES('local efficiency','Check fixture','running',$1,$1) RETURNING id",[profile])).rows[0].id);
  await engine.graph.ensure(id);await engine.graph.addGoal(id,{text:'Complete endpoint checks',objective_type:'coverage'});
  await held.query('BEGIN');await held.query("SELECT pg_advisory_xact_lock(hashtext('pi_activity_projection'))");
  const started=Date.now();await engine.launch(id);
  while(Date.now()-started<20000){const row=(await pool.query('SELECT status FROM tasks WHERE id=$1',[id])).rows[0];if(row.status==='done')break;await new Promise(r=>setTimeout(r,50));}
  const row=(await pool.query('SELECT status,stopped_reason FROM tasks WHERE id=$1',[id])).rows[0];
  if(row.status!=='done')assert.fail(JSON.stringify({row,plannerRequests,
   nodes:(await pool.query("SELECT id,kind,state,blocked_reason,payload FROM exploration_nodes WHERE task_id=$1",[id])).rows,
   calls:(await pool.query('SELECT tool_key,is_error,error_text,result FROM tool_calls ORDER BY id')).rows,
   reviews:(await pool.query('SELECT status,snapshot,confirmation FROM task_completion_reviews WHERE task_id=$1',[id])).rows}));
  assert.equal(row.stopped_reason,'coverage_complete');assert.ok(plannerRequests<=4,'hypothesis acceptance may wake one bounded planning round before Worker finish');
  const calls=(await pool.query("SELECT tool_key,is_error,preflight_ms,execution_ms,native_tool_call_id FROM tool_calls ORDER BY id")).rows;
  assert.deepEqual(calls.map(c=>c.tool_key),['add_intent','list_hypotheses','http_request','record_fact','http_request','record_fact','http_request','record_fact','submit_hypothesis_result','finish_intent','resolve_goal','confirm_completion_review']);assert.ok(calls.every(c=>!c.is_error&&c.native_tool_call_id));
  assert.ok(calls.every(c=>c.execution_ms!==null&&c.preflight_ms!==null));
  assert.ok(Date.now()-started<20000,'projection lock must not stall real Pi tool execution');
  assert.equal((await pool.query("SELECT count(*)::int n FROM findings WHERE task_id=$1",[id])).rows[0].n,0,'negative results never become fabricated findings');
  assert.deepEqual(requests,['/baseline','/candidate','/control'],'negative evidence comes from actual bounded loopback requests');
  assert.deepEqual((await pool.query('SELECT state,verdict FROM task_hypotheses WHERE task_id=$1',[id])).rows,[{state:'resolved',verdict:'not_reproduced'}]);
  const eventTypes=(await pool.query("SELECT DISTINCT event_type FROM business_events WHERE business_id=$1",[String(id)])).rows.map(r=>r.event_type);
  assert.ok(eventTypes.includes('goal_resolved')&&eventTypes.includes('task_done'));
  const deltas=(await pool.query("SELECT payload FROM business_events WHERE event_type='message_update' AND business_kind IN('planner','worker')")).rows;
  assert.ok(deltas.length>0);assert.ok(deltas.every(r=>r.payload.storage_version===2&&!r.payload.message&&!r.payload.assistantMessageEvent?.partial));
  assert.ok((await pool.query("SELECT 1 FROM business_events WHERE event_type='message_end' AND payload->'message'->>'role'='assistant' LIMIT 1")).rowCount,'complete assistant messages remain durable');
  // A second engine-owned task has an exhausted persistent allowance. The
  // independent supervisor must suspend it before any fresh model/tool call.
  const guarded=Number((await pool.query("INSERT INTO tasks(name,goal,status,llm_profile_id,active_llm_profile_id) VALUES('budget fixture','Keep existing evidence','running',$1,$1) RETURNING id",[profile])).rows[0].id);
  await engine.graph.ensure(guarded);await engine.graph.addGoal(guarded,{text:'Check guarded fixture'});
  await pool.query('INSERT INTO task_efficiency_state(task_id,active_seconds) VALUES($1,21601)',[guarded]);
  const before=mock.state.calls.length;await engine.launch(guarded);
  const end=Date.now()+5000;while(Date.now()<end&&!(await pool.query('SELECT paused FROM tasks WHERE id=$1',[guarded])).rows[0].paused)await new Promise(r=>setTimeout(r,20));
  assert.equal((await pool.query('SELECT paused FROM tasks WHERE id=$1',[guarded])).rows[0].paused,true);
  assert.equal(mock.state.calls.length,before,'budget suspension happens before fresh model execution');
  await pool.query('UPDATE tasks SET paused=FALSE WHERE id=$1',[guarded]);engine.resume(guarded);
  const resumed=Date.now()+5000;while(Date.now()<resumed&&(await pool.query('SELECT paused_reason FROM task_efficiency_state WHERE task_id=$1',[guarded])).rows[0].paused_reason)await new Promise(r=>setTimeout(r,20));
  assert.equal((await pool.query('SELECT active_seconds FROM task_efficiency_state WHERE task_id=$1',[guarded])).rows[0].active_seconds,0,'explicit resume grants a new finite allowance');
 }finally{
  await held.query('ROLLBACK');held.release();await engine.shutdown();await resetPiRuntime();mock.server.closeAllConnections();endpoint.closeAllConnections();await Promise.all([new Promise<void>(r=>mock.server.close(()=>r())),new Promise<void>(r=>endpoint.close(()=>r()))]);
  await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();await rm(dir,{recursive:true,force:true});
 }
});
