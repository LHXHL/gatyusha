import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {TaskEngine} from '../src/domains/tasks/engine.ts';
import {AgentsService} from '../src/domains/agents/service.ts';
import {AssetsService} from '../src/domains/assets/service.ts';
import {FindingsService} from '../src/domains/findings/service.ts';
import {InterceptService} from '../src/domains/intercept/service.ts';
import {SkillsService} from '../src/domains/skills/service.ts';
import {McpService} from '../src/domains/mcp/service.ts';
import {completeAchievedTask} from '../src/domains/tasks/completion.ts';
import {resetPiRuntime} from '../src/pi/session-host.ts';
import {startMockAnthropic} from './fixtures/mock-anthropic.ts';

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check:()=>Promise<boolean>,label:string){
 const end=Date.now()+45000;while(Date.now()<end){if(await check())return;await sleep(40);}assert.fail(label);
}
function textOf(value:any):string{
 if(typeof value==='string')return value;
 if(Array.isArray(value))return value.map(textOf).join('\n');
 return typeof value?.text==='string'?value.text:JSON.stringify(value??'');
}

test('native Pi workers validate a current hypothesis and actually claim queued verification before acceptance',{timeout:120000},async()=>{
 const base=loadConfig(),dsn=process.env.GATYUSHA_POC_TEST_DSN??base.database.dsn;
 assert.match(new URL(dsn).pathname,/test/i,'native hypotheses require an isolated test database');
 const schema='hypothesis_native_'+process.pid+'_'+Date.now(),admin=new Pool({connectionString:dsn});
 const dir=await mkdtemp(path.join(tmpdir(),'gatyusha-hypothesis-native-'));
 let pool:Pool|undefined,engine:TaskEngine|undefined,mock:Awaited<ReturnType<typeof startMockAnthropic>>|undefined;
 let sourceIntent=0,goalProof=0,sourceFacts:number[]=[],sourceExecutions:number[]=[],releaseQueued=()=>{};
 const holdQueued=new Promise<void>(resolve=>{releaseQueued=resolve;});
 const requests:string[]=[];
 const workerFrames:string[]=[];
 const endpoint=createServer((req,res)=>{
  const pathname=new URL(req.url!,'http://local.fixture').pathname;requests.push(pathname);
  const respond=()=>{if(res.destroyed)return;res.setHeader('content-type','text/plain');
   if(pathname.endsWith('/control')){res.statusCode=404;res.end('CONTROL_ABSENT');}
   else res.end(pathname==='/current/proof'?'CONTROLLED_MARKER':'BASELINE_MARKER');};
  if(pathname==='/queued/proof')void holdQueued.then(respond);else respond();
 });
 await new Promise<void>(resolve=>endpoint.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+(endpoint.address() as {port:number}).port;
 try{
  await admin.query('CREATE SCHEMA '+schema);
  pool=new Pool({connectionString:dsn,options:'-c search_path='+schema});await runMigrations(pool);
  await mkdir(path.join(dir,'agent'));await mkdir(path.join(dir,'skills'));
  await writeFile(path.join(dir,'agent/models.json'),'{"providers":{}}');
  await pool.query("UPDATE strategic_settings SET config=jsonb_set(config,'{enabled}','false')");
  await pool.query("UPDATE agents SET max_turns=40,run_seconds=60 WHERE key='worker'");
  mock=await startMockAnthropic(0,{marker:'HYPOTHESIS_NATIVE_FIXTURE_COMPLETE',delayMs:15,tool:body=>{
   const history=((body.messages??[]) as any[]).flatMap(message=>Array.isArray(message.content)?message.content:[]);
   const packetIndex=history.findLastIndex(block=>block.type==='text'&&String(block.text).includes('当前结构化交接包：\n'));
   const blocks=packetIndex<0?history:history.slice(packetIndex);
   const used=blocks.filter(block=>block.type==='tool_use'),results=blocks.filter(block=>block.type==='tool_result');
   const first=blocks.find(block=>block.type==='text'&&String(block.text).includes('当前结构化交接包：\n'));
   if(!first){
    if(!((body.tools??[]) as any[]).some(tool=>tool.name==='resume_intent')||used.length)return undefined;
    const plannerText=String(blocks.find(block=>block.type==='text'&&String(block.text).includes('【本轮结案复审与未完成工作，不受摘要裁剪】'))?.text??'');
    if(!plannerText)return undefined;
    const review=JSON.parse(plannerText.split('【本轮结案复审与未完成工作，不受摘要裁剪】\n')[1]!.split('\n')[0]!);
    if(review.pending_hypotheses?.length)return undefined;
    if(review.unfinished_intents.some((intent:any)=>Number(intent.id)===sourceIntent))return {name:'resume_intent',input:{intent_id:sourceIntent,reason:'The queued hypothesis has now passed actual execution and result acceptance',next_step:'Recheck the source handoff with a fresh local observation and complete its current attempt',evidence_ids:sourceFacts}};
    if(review.required&&goalProof)return {name:'confirm_completion_review',input:{token:review.token,reason:'Both local hypotheses have actual executed outcomes and the resumed source handoff is accepted',evidence_ids:[goalProof],goal_reviews:review.goals.map((goal:any)=>({goal_id:Number(goal.id),request_quote:'verify the controlled local marker',acceptance:'The actual local marker and both hypothesis acceptance outcomes are recorded',evidence_ids:[goalProof],unresolved_items:[]}))}};
    return undefined;
   }
   const packet=JSON.parse(String(first.text).split('当前结构化交接包：\n')[1]!);
   workerFrames.push(JSON.stringify(body.messages));
   const read=(name:string,index=-1)=>{const call=used.filter(block=>block.name===name).at(index);return textOf(results.find(result=>result.tool_use_id===call?.id)?.content);};
   const json=(name:string,index=-1)=>{const value=read(name,index);try{return JSON.parse(value);}catch{return {};}};
   const facts=results.flatMap(result=>[...textOf(result.content).matchAll(/fact recorded: (\d+)/g)].map(match=>Number(match[1])));
   const executions=(name='http_request')=>used.filter(block=>block.name===name).flatMap(call=>[...textOf(results.find(result=>result.tool_use_id===call.id)?.content).matchAll(/tool_call_id=(\d+)/g)].map(match=>Number(match[1])));
   const request=(route:string)=>({name:'http_request',input:{url:origin+route}});
   const observation=(label:string)=>({name:'record_fact',input:{summary:'NATIVE_HYPOTHESIS '+label,confidence:'observed',evidence:read('http_request')}});
   const record=(assignment:'current'|'queued',basis:number[])=>({name:'record_hypothesis',input:{
    statement:assignment==='current'?'The current fixture candidate returns CONTROLLED_MARKER':'The queued fixture candidate returns CONTROLLED_MARKER',
    context_key:origin+'/'+assignment,surface:origin,validation_plan:'Read the baseline, candidate and absent-object control from this same loopback fixture',
    acceptance_criteria:'Candidate returns CONTROLLED_MARKER while baseline and absent-object control differ',
    rejection_criteria:'Candidate returns the same BASELINE_MARKER as the baseline while absent-object control differs',
    basis_evidence_ids:basis,assignment,request_quote:'verify the controlled local marker',
   }});
   const result=(h:any,verdict:'confirmed'|'not_reproduced',evidence:number[],receipts:number[])=>({name:'submit_hypothesis_result',input:{
    hypothesis_id:Number(h.hypothesis_id??h.id),revision:Number(h.revision),verdict,
    summary:verdict==='confirmed'?'The real loopback candidate differs from both baseline and absent-object control':'The real loopback candidate matches baseline; the absent-object control differs',
    baseline_id:evidence[0],proof_id:evidence[1],control_id:evidence[2],execution_ids:receipts,
   }});
   const step=used.length;
   if(Number(packet.intent.id)===sourceIntent){
    if(packet.intent.payload?.continuation)return [request('/completion'),observation('source continuation'),{name:'finish_intent',input:{outcome:'complete',summary:'Source handoff resumed after queued result acceptance',acceptance:'The queued hypothesis is accepted and a new source-attempt observation confirms completion',evidence_ids:facts}}][step];
    const h=json('record_hypothesis',0);
    sourceFacts=facts.slice(1,4);sourceExecutions=executions().slice(1,4);
    return [request('/seed'),observation('source observation'),record('current',[facts[0]]),
     {name:'finish_intent',input:{outcome:'complete',summary:'premature fixture completion',acceptance:'The source observation is saved',evidence_ids:[facts[0]]}},
     result(h,'confirmed',[facts[0],facts[0],facts[0]],[]),
     request('/current/baseline'),observation('current baseline'),request('/current/proof'),observation('current proof'),request('/current/control'),observation('current control'),
     result(h,'confirmed',facts.slice(1,4),executions().slice(1,4)),record('queued',[facts[2]]),
     {name:'finish_intent',input:{outcome:'partial',summary:'Current hypothesis verified; queued verification remains owned by another Worker',next_step:'Wait for actual acceptance of the queued hypothesis, then resume this source handoff',evidence_ids:facts}},
    ][step];
   }
   const listed=json('list_hypotheses');
   const list=Array.isArray(listed)?listed:listed.items??listed.hypotheses??[];
   const h=list.find((item:any)=>String(item.statement).includes('queued fixture'))??{
    hypothesis_id:packet.intent.payload?.hypothesis_id??packet.intent.payload?.source_hypothesis_id,
    revision:packet.intent.payload?.hypothesis_revision??1,
   };
   return [{name:'list_hypotheses',input:{}},result(h,'not_reproduced',sourceFacts,sourceExecutions),
    request('/queued/baseline'),observation('queued baseline'),request('/queued/proof'),observation('queued proof'),request('/queued/control'),observation('queued control'),
    result(h,'not_reproduced',facts,executions()),
    {name:'finish_intent',input:{outcome:'complete',summary:'Queued hypothesis tested with actual local requests',acceptance:'The candidate matches baseline and the absent-object control differs; the hypothesis result was accepted',evidence_ids:facts}},
   ][step];
  }});
  const profile=Number((await pool.query("INSERT INTO llm_profiles(name,format,model,base_url,api_key,is_default) VALUES('hypothesis native','anthropic','mock-1',$1,'fixture',true) RETURNING id",['http://127.0.0.1:'+(mock.server.address() as {port:number}).port])).rows[0].id);
  const config={...base,dataDir:dir,pi:{...base.pi,agentDir:path.join(dir,'agent'),modelsPath:path.join(dir,'agent/models.json')}},dlq=path.join(dir,'dlq');
  engine=new TaskEngine(pool,config,{agents:new AgentsService(pool,dlq),assets:new AssetsService(pool,dlq),findings:new FindingsService(pool,dlq),intercept:new InterceptService(pool,dlq),skills:new SkillsService(pool,dlq,path.join(dir,'skills')),mcp:new McpService(pool,dlq),settingsConsumers:{get:()=>({workers:2,taskConcurrencyEnabled:false,taskConcurrencyLimit:2,trafficCapture:false}),getRebuildCount:()=>0}});
  await engine.adaptive.seed();
  const taskId=Number((await pool.query("INSERT INTO tasks(name,description,goal,status,llm_profile_id,active_llm_profile_id,worker_limit,timeout_seconds) VALUES('hypothesis native','only controlled loopback HTTP','verify the controlled local marker','running',$1,$1,2,90) RETURNING id",[profile])).rows[0].id);
  await engine.graph.ensure(taskId);const goal=await engine.graph.addGoal(taskId,{text:'verify the controlled local marker'});
  sourceIntent=await engine.graph.addIntent(taskId,{summary:'NATIVE_HYPOTHESIS_SOURCE',stop_condition:'Actual current and queued hypothesis outcomes are recorded'});
  await engine.bootstrap(taskId);
  await until(async()=>requests.includes('/queued/proof'),'queued hypothesis was never actually claimed and executed');
  goalProof=Number((await pool.query("SELECT id FROM exploration_nodes WHERE task_id=$1 AND payload->>'summary'='NATIVE_HYPOTHESIS current proof'",[taskId])).rows[0].id);
  await engine.graph.proveGoal(taskId,goal,goalProof);
  assert.equal(await completeAchievedTask(pool,taskId),false,'a goal proof cannot bypass a running, unaccepted queued hypothesis');
  assert.equal((await pool.query('SELECT status FROM tasks WHERE id=$1',[taskId])).rows[0].status,'running');
  releaseQueued();
  await until(async()=>Number((await pool!.query("SELECT count(*) AS n FROM task_hypotheses WHERE task_id=$1 AND state='resolved'",[taskId])).rows[0].n)===2,'native hypotheses did not reach evidence-backed acceptance');
  await until(async()=>Number((await pool!.query("SELECT count(*) AS n FROM exploration_nodes WHERE task_id=$1 AND kind='intent' AND state='done'",[taskId])).rows[0].n)>=2,'native hypothesis Workers did not complete after their results were accepted');
  await until(async()=>(await pool!.query('SELECT status FROM tasks WHERE id=$1',[taskId])).rows[0].status==='done','Planner did not consume current hypothesis acceptance before completing the task');
  const hypotheses=(await pool.query('SELECT * FROM task_hypotheses WHERE task_id=$1 ORDER BY id',[taskId])).rows;
  assert.equal(hypotheses.length,2);assert.ok(hypotheses.every(row=>Number(row.assigned_intent_id)>0));
  assert.notEqual(hypotheses[0].assigned_intent_id,hypotheses[1].assigned_intent_id,'queued hypothesis owns a separate production Worker claim');
  const audit=(await pool.query("SELECT tool_key,is_error,native_tool_call_id,execution_ms FROM tool_calls WHERE business_kind='worker' AND run_id=$1 ORDER BY id",['task-'+taskId])).rows;
  const rejected=audit.filter(row=>row.is_error);
  assert.ok(rejected.some(row=>row.tool_key==='finish_intent'),'the premature Worker finish was rejected');
  assert.equal(rejected.filter(row=>row.tool_key==='submit_hypothesis_result').length,2,'zero-execution and foreign-attempt evidence were rejected');
  assert.equal(audit.filter(row=>row.tool_key==='http_request'&&!row.is_error&&row.execution_ms!==null).length,8);
  assert.ok(audit.every(row=>row.native_tool_call_id),'native tool call provenance is present');
  assert.ok(workerFrames.length>0&&workerFrames.every(frame=>frame.includes('protectedEvidence')),'every native Worker turn receives its protected inputs');
  assert.ok(workerFrames.some(frame=>frame.includes('NATIVE_HYPOTHESIS source observation')&&frame.includes('basis_evidence_ids')));
  const deliveries=(await pool.query("SELECT payload FROM business_events WHERE business_kind='worker' AND event_type='context_material_delivery'")).rows;
  assert.ok(deliveries.some(row=>row.payload.integrity?.ok&&row.payload.full_evidence_ids?.length),'delivery ledger records protected evidence separately from acceptance');
  console.log('HYPOTHESIS_NATIVE_RECEIPT',JSON.stringify({requests,hypotheses:hypotheses.map(row=>({id:row.id,state:row.state,verdict:row.verdict,assigned_intent_id:row.assigned_intent_id})),audited_tools:audit.length,expected_rejections:rejected.length}));
 }catch(error){
  if(pool){
   console.error('HYPOTHESIS_NATIVE_FAILURE',JSON.stringify({
    hypotheses:(await pool.query('SELECT id,state,verdict,statement,assigned_intent_id,result FROM task_hypotheses ORDER BY id')).rows,
    errors:(await pool.query('SELECT tool_key,error_text,params FROM tool_calls WHERE is_error ORDER BY id')).rows,
    intents:(await pool.query("SELECT id,state,blocked_reason,last_error FROM exploration_nodes WHERE kind='intent' ORDER BY id")).rows,
   }));
  }
  throw error;
 }finally{
  releaseQueued();await engine?.shutdown();resetPiRuntime();endpoint.closeAllConnections();mock?.server.closeAllConnections();
  await new Promise<void>(resolve=>endpoint.close(()=>resolve()));
  if(mock)await new Promise<void>(resolve=>mock!.server.close(()=>resolve()));
  await pool?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();await rm(dir,{recursive:true,force:true});
 }
});
