import assert from 'node:assert/strict';import {test} from 'node:test';import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';import {runMigrations} from '../src/db/migrate.ts';import {ExplorationService} from '../src/domains/exploration/service.ts';import {registerGraphTools} from '../src/domains/exploration/tools.ts';import {assembleTools} from '../src/domains/tools/assembly.ts';import {createHostedSession,resetPiRuntime,type HostedSession} from '../src/pi/session-host.ts';import {startMockAnthropic} from './fixtures/mock-anthropic.ts';
import {createServer} from 'node:http';
import {registerBusinessTools} from '../src/domains/tools/business.ts';
import {runTool} from '../src/domains/tools/gate.ts';
import {AssetsService} from '../src/domains/assets/service.ts';
import {FindingsService} from '../src/domains/findings/service.ts';
test('F03 actual Pi planner consumes nonempty inherited coverage then expands the source digest from the returned receipt',async()=>{
 const base=loadConfig(),schema='codex_overview_native_'+process.pid+'_'+Date.now(),dir=await mkdtemp(path.join(tmpdir(),'gatyusha-overview-native-')),admin=new Pool({connectionString:base.database.dsn});await admin.query('CREATE SCHEMA '+schema);const pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});await runMigrations(pool);await mkdir(path.join(dir,'agent'));await writeFile(path.join(dir,'agent/models.json'),'{"providers":{}}');
 const config={...base,dataDir:dir,pi:{...base.pi,agentDir:path.join(dir,'agent'),modelsPath:path.join(dir,'agent/models.json')}};let host:HostedSession|undefined;
 const requests:string[]=[];
 const endpoint=createServer((req,res)=>{requests.push(req.url??'');res.setHeader('content-type','text/plain');res.end('OVERVIEW_EXECUTED_HTTP_MARKER');});
 await new Promise<void>(resolve=>endpoint.listen(0,'127.0.0.1',resolve));
 const target='http://127.0.0.1:'+(endpoint.address() as {port:number}).port+'/observed';
 const mock=await startMockAnthropic(0,{marker:'OVERVIEW_CONSUMED',tool:body=>{const calls=(body.messages as any[]).flatMap(m=>m.content??[]).filter(c=>c.type==='tool_use');if(!calls.length)return {name:'graph_overview',input:{}};if(calls.length===1){const serialized=JSON.stringify(body.messages),matches=serialized.includes('COLD SOURCE')&&serialized.includes('coverage')&&serialized.includes('from_intent');return {name:'expand_digest',input:{id:matches?901:501}};}return undefined;}});
 try{
  await pool.query(`INSERT INTO explorations(id,description,goal) VALUES(10,'owner','goal'),(11,'source','source goal');INSERT INTO tasks(id,exploration_id,name,goal) VALUES(100,10,'owner','goal'),(101,11,'source','source');INSERT INTO task_relations(task_id,source_task_id) VALUES(100,101);INSERT INTO exploration_nodes(id,task_id,exploration_id,kind,state,payload) VALUES(502,100,10,'intent','done','{"summary":"finished work"}'),(507,101,11,'fact','confirmed','{"summary":"SOURCE COMPACT MEMBER","confidence":"inferred"}'),(901,101,11,'digest','active','{"body":"COLD SOURCE"}');INSERT INTO exploration_edges(exploration_id,src_id,dst_id,rel) VALUES(11,901,507,'covers');INSERT INTO task_scope(task_id,kind,net,source) VALUES(100,'ip','127.0.0.1/32','agent');`);
  await pool.query("INSERT INTO assets(id,type,url,domain,ip,value) VALUES(1,'endpoint',$1,'127.0.0.1','127.0.0.1',$1)",[target]);
  const profile=Number((await pool.query("INSERT INTO llm_profiles(name,format,model,base_url,api_key,is_default) VALUES('planner overview','anthropic','mock-1',$1,'fixture',true) RETURNING id",['http://127.0.0.1:'+(mock.server.address() as {port:number}).port])).rows[0].id);
  const graph=new ExplorationService(pool);registerGraphTools(pool,graph,()=>{});
  const dlq=path.join(dir,'dlq.jsonl');
  registerBusinessTools({assets:new AssetsService(pool,dlq),findings:new FindingsService(pool,dlq)});
  const executed=await runTool(pool,'http_request',{url:target},{agentKey:'worker',taskId:100,intentId:502,businessKind:'worker',businessId:'task-100-overview-coverage',cwd:dir});
  assert.equal(executed.status,'executed');const executionId=Number(executed.toolCallId);assert.ok(Number.isSafeInteger(executionId)&&executionId>0);
  assert.match(JSON.stringify(executed.output),/OVERVIEW_EXECUTED_HTTP_MARKER/);
  assert.deepEqual(requests,['/observed'],'coverage fixture must perform the real loopback request');
  const factId=await graph.recordFact(100,{summary:'owner confirmed evidence',confidence:'observed',evidence:JSON.stringify(executed.output),asset_ids:[1],validation:{tool_call_ids:[executionId]}},'worker',502);
  const receipt=(await pool.query('SELECT fact_id,tool_call_id FROM asset_test_evidence WHERE task_id=100 AND asset_id=1')).rows[0];
  assert.equal(Number(receipt.fact_id),factId);assert.equal(Number(receipt.tool_call_id),executionId);
  const tools=await assembleTools(pool,['graph_overview','expand_digest'],{agentKey:'planner',taskId:100,businessKind:'planner',businessId:'overview-native',cwd:dir},{});
  host=await createHostedSession(pool,config,{kind:'planner',businessId:'overview-native',systemPrompt:'Read actual planner state and expand the source digest supplied by the overview.',provider:'profile-'+profile,profileBinding:true,cwd:dir,customTools:tools,freshContext:true});await host.session.prompt('Inspect the current task and inherited evidence.');await host.flushEvents();
  const audits=(await pool.query("SELECT tool_key,result,is_error,native_tool_call_id FROM tool_calls WHERE business_id='overview-native' ORDER BY id")).rows;assert.deepEqual(audits.map(r=>r.tool_key),['graph_overview','expand_digest']);assert.ok(audits.every(r=>!r.is_error&&r.native_tool_call_id));assert.equal(audits[0].result.coverage.tested,1);assert.equal(audits[0].result.recent_facts[0].from_intent,502);assert.equal(audits[0].result.related_tasks[0].source_task_id,101);assert.equal(audits[1].result.source_task_id,101);assert.equal(audits[1].result.members[0].summary,'SOURCE COMPACT MEMBER');assert.equal(mock.state.calls.length,3);assert.ok(JSON.stringify(mock.state.calls[2]!.body?.messages).includes('SOURCE COMPACT MEMBER'));
  assert.equal(Number((await pool.query("SELECT count(*) FROM exploration_nodes WHERE task_id=100 AND kind='intent' AND state='open'")).rows[0].count),0,'inherited work never inserted into current frontier');
 }finally{await host?.dispose();await resetPiRuntime();mock.server.closeAllConnections();await new Promise<void>(r=>mock.server.close(()=>r()));endpoint.closeAllConnections();await new Promise<void>(resolve=>endpoint.close(()=>resolve()));await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();await rm(dir,{recursive:true,force:true});}
});
