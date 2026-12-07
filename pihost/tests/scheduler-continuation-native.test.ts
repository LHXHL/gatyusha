import {plannerFacts} from './fixtures/planner-input.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {Pool} from 'pg';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {TaskEngine} from '../src/domains/tasks/engine.ts';
import {AgentsService} from '../src/domains/agents/service.ts';
import {AssetsService} from '../src/domains/assets/service.ts';
import {FindingsService} from '../src/domains/findings/service.ts';
import {InterceptService} from '../src/domains/intercept/service.ts';
import {startMockAnthropic} from './fixtures/mock-anthropic.ts';
import {resetPiRuntime} from '../src/pi/session-host.ts';

test('native planner resumes partial work, worker validates the same intent, and only then completes the goal',{timeout:60000},async()=>{
 const base=loadConfig();assert.match(base.database.dsn,/test/i,'use an isolated test database');
 const schema='scheduler_native_'+process.pid+'_'+Date.now(),admin=new Pool({connectionString:base.database.dsn});
 await admin.query('CREATE SCHEMA '+schema);
 const pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});
 const dir=await mkdtemp(path.join(tmpdir(),'gatyusha-scheduler-native-'));let engine:TaskEngine|undefined;
 const requests:string[]=[],endpoint=createServer((req,res)=>{
  const pathname=new URL(req.url!,'http://loopback.fixture').pathname;requests.push(pathname);res.setHeader('content-type','text/plain');
  if(pathname==='/page/1')res.end('PAGE_1_INDEXED');
  else if(pathname==='/page/2')res.end('PAGE_2_INDEXED');
  else{res.statusCode=404;res.end('CONTROL_PAGE_ABSENT');}
 });
 await new Promise<void>(resolve=>endpoint.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+(endpoint.address() as {port:number}).port;
 const originalRequest='Index both fixture pages using only the controlled loopback service.';
 let workerRuns=0,resumeCalls=0;
 const textOf=(value:any):string=>typeof value==='string'?value:Array.isArray(value)?value.map(textOf).join('\n'):typeof value?.text==='string'?value.text:JSON.stringify(value??'');
 const mock=await startMockAnthropic(0,{delayMs:5,tool:body=>{
  const names=(body.tools as {name:string}[]).map(t=>t.name),messages=body.messages as any[],last=messages.at(-1);
  const result=last?.content?.some((c:any)=>c.type==='tool_result');
  const input=last?.content?.filter((c:any)=>c.type==='text').map((c:any)=>c.text).join('')??'';
  if(names.includes('prove_goal')){
   if(result)return undefined;
   const overview=JSON.parse(input.split('任务探索图概览：\n')[1].split('\n操作约束：')[0]);
   const review=JSON.parse(input.split('【本轮结案复审与未完成工作，不受摘要裁剪】\n')[1].split('\n')[0]);
   if(review.required&&!review.unfinished_intents.length)return {name:'confirm_completion_review',input:{token:review.token,reason:'Both local fixture pages have evidence and the original request is fully covered',evidence_ids:review.goals.flatMap((g:any)=>g.evidence_ids),goal_reviews:review.goals.map((g:any)=>({goal_id:Number(g.id),request_quote:review.request_sources[0].text,acceptance:'The linked observed page results cover both pages requested by the user',evidence_ids:g.evidence_ids,unresolved_items:[]})),dispositions:[]}};
   if(review.unfinished_intents.length){resumeCalls++;return {name:'resume_intent',input:{intent_id:Number(review.unfinished_intents[0].id),reason:'The first page was saved; the second page is still required',next_step:'Index fixture page 2'}};}
   if(overview.recent_done_intents.some((n:any)=>n.state==='done'))return {name:'prove_goal',input:{goal_id:overview.goals[0].id,evidence_id:plannerFacts(input,overview).find((fact:any)=>fact.summary==='Both fixture pages indexed with current-attempt observations').id,reason:'Both fixture pages now have current observed results and the execution hypothesis was accepted'}};
   if(!overview.frontier_open&&!overview.running_intents.length&&!overview.done_intents_total)return {name:'add_intent',input:{summary:'Index the two local fixture pages',test_key:'two-page-fixture',hypothesis:'both fixture pages can be indexed',stop_condition:'both fixture pages have saved observations'}};
   return undefined;
  }
  if(names.includes('finish_intent')){
   const history=messages.flatMap(message=>Array.isArray(message.content)?message.content:[]);
   const packetIndex=history.findLastIndex(block=>block.type==='text'&&String(block.text).includes('当前结构化交接包：\n'));
   const blocks=history.slice(packetIndex),packet=JSON.parse(String(blocks[0].text).split('当前结构化交接包：\n')[1]!);
   const used=blocks.filter(block=>block.type==='tool_use'),results=blocks.filter(block=>block.type==='tool_result');
   const read=(name:string,index=-1)=>{const call=used.filter(block=>block.name===name).at(index);return textOf(results.find(item=>item.tool_use_id===call?.id)?.content);};
   const facts=results.flatMap(item=>[...textOf(item.content).matchAll(/fact recorded: (\d+)/g)].map(match=>Number(match[1])));
   const executions=used.filter(block=>block.name==='http_request').flatMap(call=>[...textOf(results.find(item=>item.tool_use_id===call.id)?.content).matchAll(/tool_call_id=(\d+)/g)].map(match=>Number(match[1])));
   const request=(route:string)=>({name:'http_request',input:{url:origin+route}});
   const observation=(summary:string,includeBaseline=false)=>({name:'record_fact',input:{summary,confidence:'observed',evidence:
    (includeBaseline?'Current-attempt page 1 baseline:\n'+read('http_request',0)+'\nCurrent-attempt page 2 observation:\n':'')+read('http_request')}});
   const step=used.length;if(!step)workerRuns++;
   if(Number(packet.intent.attempts)===1)return [request('/page/1'),observation('Fixture page 1 indexed'),
    {name:'finish_intent',input:{outcome:'partial',summary:'Only the first fixture page is saved',next_step:'Index fixture page 2 and validate the outstanding hypothesis with fresh baseline, proof and absent-page control',evidence_ids:facts}},
   ][step];
   const hypothesis=packet.hypotheses.items[0];
   return [request('/page/1'),observation('Fixture page 1 rechecked in current attempt'),
    request('/page/2'),observation('Both fixture pages indexed with current-attempt observations',true),
    request('/missing-page'),observation('Fixture absent-page negative control'),
    {name:'submit_hypothesis_result',input:{hypothesis_id:Number(hypothesis.id),revision:Number(hypothesis.revision),verdict:'confirmed',
      summary:'The current attempt actually read both local fixture pages and the absent-page control returned a distinct 404 response',
      baseline_id:facts[0],proof_id:facts[1],control_id:facts[2],execution_ids:executions}},
    {name:'finish_intent',input:{outcome:'complete',summary:'Both fixture pages are now indexed',acceptance:'Fresh baseline, page 2 proof and absent-page control passed the canonical hypothesis acceptance in this same attempt',evidence_ids:facts}},
   ][step];
  }
  return undefined;
 }});
 try{
  await runMigrations(pool);await mkdir(path.join(dir,'agent'));await writeFile(path.join(dir,'agent/models.json'),'{"providers":{}}');
  const config={...base,dataDir:dir,pi:{...base.pi,agentDir:path.join(dir,'agent'),modelsPath:path.join(dir,'agent/models.json')}};
  const profile=Number((await pool.query("INSERT INTO llm_profiles(name,format,model,base_url,api_key,is_default) VALUES('scheduler fixture','anthropic','mock-1',$1,'fixture',true) RETURNING id",['http://127.0.0.1:'+(mock.server.address() as any).port])).rows[0].id);
  const dlq=path.join(dir,'events.jsonl');
  engine=new TaskEngine(pool,config,{agents:new AgentsService(pool,dlq),assets:new AssetsService(pool,dlq),findings:new FindingsService(pool,dlq),intercept:new InterceptService(pool,dlq),settingsConsumers:{get:()=>({workers:1,taskConcurrencyEnabled:false,taskConcurrencyLimit:1,trafficCapture:false}),getRebuildCount:()=>0}});
  await engine.adaptive.seed();
  const task=Number((await pool.query("INSERT INTO tasks(name,goal,original_request,status,llm_profile_id,active_llm_profile_id) VALUES('two-page fixture','Index both fixture pages',$2::jsonb,'running',$1,$1) RETURNING id",[profile,JSON.stringify({kind:'direct',text:originalRequest})])).rows[0].id);
  await engine.graph.ensure(task);await engine.graph.addGoal(task,{text:'Both fixture pages are indexed'});
  await engine.launch(task);
  const end=Date.now()+40000;
  while(Date.now()<end&&(await pool.query('SELECT status FROM tasks WHERE id=$1',[task])).rows[0].status!=='done')await new Promise(r=>setTimeout(r,50));
  const taskRow=(await pool.query('SELECT status,paused FROM tasks WHERE id=$1',[task])).rows[0];
  if(taskRow.status!=='done'){
   const diagnostic={workerRuns,resumeCalls,requests:mock.state.calls.length,intents:(await pool.query("SELECT id,state,attempts,blocked_reason,last_error,payload->'worker_result' AS result FROM exploration_nodes WHERE task_id=$1 AND kind='intent'",[task])).rows,
    tools:(await pool.query('SELECT tool_key,is_error,error_text,left(result::text,800) AS result FROM tool_calls ORDER BY id')).rows,
    events:(await pool.query("SELECT event_type,payload FROM business_events WHERE business_id=$1 AND event_type IN('planner_error','planner_review_scheduled','task_error','intent_blocked') ORDER BY seq DESC LIMIT 8",[String(task)])).rows};
   assert.fail(JSON.stringify(diagnostic));
  }
  assert.equal(taskRow.status,'done');assert.equal(taskRow.paused,false);
  assert.equal(workerRuns,2);assert.equal(resumeCalls,1);
  const intents=(await pool.query("SELECT state,attempts,payload FROM exploration_nodes WHERE task_id=$1 AND kind='intent'",[task])).rows;
  assert.equal(intents.length,1,'continuation must not duplicate the direction');assert.equal(intents[0].state,'done');assert.equal(intents[0].attempts,2);
  assert.equal(intents[0].payload.worker_result.outcome,'complete');
  const results=(await pool.query("SELECT payload->>'outcome' AS outcome FROM business_events WHERE business_id=$1 AND event_type='worker_result_submitted' ORDER BY seq",[String(task)])).rows;
  assert.deepEqual(results.map(r=>r.outcome),['partial','complete']);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM business_events WHERE business_id=$1 AND event_type='intent_resumed'",[String(task)])).rows[0].n,1);
  const hypothesis=(await pool.query('SELECT state,verdict,result FROM task_hypotheses WHERE task_id=$1',[task])).rows;
  assert.equal(hypothesis.length,1,'the original add_intent.hypothesis remains a canonical validation obligation');assert.equal(hypothesis[0].state,'resolved');assert.equal(hypothesis[0].verdict,'confirmed');assert.equal(hypothesis[0].result.attempt,2);
  assert.equal(hypothesis[0].result.execution_ids.length,3);assert.equal(new Set(hypothesis[0].result.execution_ids).size,3);
  assert.deepEqual(requests,['/page/1','/page/1','/page/2','/missing-page']);
  const executionAudit=(await pool.query("SELECT tool_key,is_error,execution_ms FROM tool_calls WHERE tool_key IN('http_request','submit_hypothesis_result') ORDER BY id")).rows;
  assert.equal(executionAudit.filter(row=>row.tool_key==='http_request').length,4);assert.ok(executionAudit.every(row=>!row.is_error&&row.execution_ms!==null));
  const accepted=(await pool.query("SELECT payload FROM business_events WHERE business_id=$1 AND event_type='completion_review_confirmed' ORDER BY seq DESC LIMIT 1",[String(task)])).rows[0].payload;
  assert.equal(accepted.outcome,'achieved');assert.equal(accepted.goal_reviews[0].request_quote,originalRequest);
  console.log('SCHEDULER_CONTINUATION_RECEIPT',JSON.stringify({workerRuns,resumeCalls,requests,intents:intents.length,attempts:intents[0].attempts,worker_outcomes:results.map(row=>row.outcome),hypothesis:{state:hypothesis[0].state,verdict:hypothesis[0].verdict,attempt:hypothesis[0].result.attempt,executions:hypothesis[0].result.execution_ids.length},original_request_reviewed:true}));
 }finally{
  await engine?.shutdown();await resetPiRuntime();mock.server.closeAllConnections();await new Promise<void>(r=>mock.server.close(()=>r()));
  endpoint.closeAllConnections();await new Promise<void>(resolve=>endpoint.close(()=>resolve()));
  await pool.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();await rm(dir,{recursive:true,force:true});
 }
});
