import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {ExplorationService} from '../src/domains/exploration/service.ts';
import {PlannerReadContext} from '../src/domains/exploration/planner-reads.ts';
import {registerGraphTools} from '../src/domains/exploration/tools.ts';
import {assembleTools} from '../src/domains/tools/assembly.ts';
import {createHostedSession,resetPiRuntime,type HostedSession} from '../src/pi/session-host.ts';
import {startMockAnthropic} from './fixtures/mock-anthropic.ts';

type Row=Record<string,any>;
function text(value:unknown):string{
 if(typeof value==='string')return value;
 if(!Array.isArray(value))return '';
 return value.filter(block=>block?.type==='text').map(block=>String(block.text??'')).join('');
}
function toolResult(body:Row|undefined,nativeId:string):Row|undefined{
 for(const message of body?.messages??[])for(const block of Array.isArray(message.content)?message.content:[]){
  if(block.type!=='tool_result'||block.tool_use_id!==nativeId)continue;
  try{return JSON.parse(text(block.content));}catch{return undefined;}
 }
 return undefined;
}

test('actual Pi planner wire preserves full anchors, force_full and the global frame through SDK compaction',{timeout:60000},async()=>{
 const base=loadConfig();assert.match(new URL(base.database.dsn).pathname,/test/i,'wire fixture requires an isolated test database');
 const schema='planner_reads_wire_'+process.pid+'_'+Date.now(),dir=await mkdtemp(path.join(tmpdir(),'gatyusha-planner-reads-wire-'));
 const admin=new Pool({connectionString:base.database.dsn});let pool:Pool|undefined,host:HostedSession|undefined;
 const detail='WIRE_FULL_READ_ANCHOR Synthetic fixture text, not observed execution evidence. '.repeat(120);
 const plannerFrame={text:[
  'ORIGINAL_REQUEST_FULL: preserve the complete original synthetic read request.',
  'USER_AMENDMENT_FULL: retain the older item together with the newer relationship.',
  'OPERATING_CONSTRAINT_FULL: read only synthetic fixtures; do not execute actions.',
  'COMPLETE_FACT_CATALOGUE_FULL: #501 and #502, including their derived_from relation.',
  'PENDING_REVIEW_FULL: no finding or execution verdict is implied by this fixture.',
 ].join('\n')};
 let version='',secondVersion='',mode:'initial'|'summarize'|'after_compaction'|'fresh'='initial',continuation=0;
 const mock=await startMockAnthropic(0,{marker:'READ_WIRE_COMPLETE',text:(_body,call)=>mode==='summarize'?'COMPACTION_SUMMARY_MARKER':'READ_WIRE_COMPLETE_'+call,tool:(body,call)=>{
  const first=toolResult(body,'toolu_1');if(typeof first?.read_version==='string')version=first.read_version;
  if(mode==='summarize')return undefined;
  if(mode==='fresh'||mode==='after_compaction')return continuation++===0?{name:'node_detail',input:{id:501,known_version:version}}:undefined;
  switch(call){
   case 1:return {name:'node_detail',input:{id:501}};
   case 2:return {name:'node_detail',input:{id:501,known_version:version}};
   case 3:return {name:'node_detail',input:{id:501,known_version:version,force_full:true}};
   case 4:return {name:'node_detail',input:{id:501}};
   case 5:return {name:'read_nodes',input:{nodes:[{id:501},{id:502}]}};
   case 6:{
    const batch=toolResult(body,'toolu_5');secondVersion=String(batch?.nodes?.find((node:Row)=>node.id===502)?.version??'');
    return {name:'read_nodes',input:{nodes:[{id:501,known_version:version},{id:502,known_version:secondVersion}]}};
   }
   default:return undefined;
  }
 }});
 try{
  await admin.query('CREATE SCHEMA '+schema);pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});await runMigrations(pool);
  await mkdir(path.join(dir,'agent'));await writeFile(path.join(dir,'agent/models.json'),'{"providers":{}}');
  const config={...base,dataDir:dir,pi:{...base.pi,agentDir:path.join(dir,'agent'),modelsPath:path.join(dir,'agent/models.json')}};
  await pool.query(`INSERT INTO explorations(id,description,goal) VALUES(10,'pure read fixture','fixture');
   INSERT INTO tasks(id,exploration_id,name,goal,status) VALUES(100,10,'pure read fixture','read synthetic fixture data','running');`);
  await pool.query(`INSERT INTO exploration_nodes(id,task_id,exploration_id,kind,state,payload) VALUES
    (501,100,10,'fact','confirmed',$1::jsonb),(502,100,10,'fact','confirmed',$2::jsonb)`,
   [JSON.stringify({summary:'Synthetic fixture documentation',confidence:'inferred',detail}),JSON.stringify({summary:'Second synthetic fixture documentation',confidence:'inferred',detail:'SECOND_FULL_WIRE_BODY '+detail})]);
  await pool.query("INSERT INTO exploration_edges(exploration_id,src_id,dst_id,rel) VALUES(10,501,502,'derived_from')");
  const profile=Number((await pool.query("INSERT INTO llm_profiles(name,format,model,base_url,api_key,is_default) VALUES('planner read wire','anthropic','mock-1',$1,'fixture',true) RETURNING id",['http://127.0.0.1:'+(mock.server.address() as {port:number}).port])).rows[0].id);
  registerGraphTools(pool,new ExplorationService(pool),()=>{});
  async function session(businessId:string){
   const plannerReads=new PlannerReadContext();
   const ctx={agentKey:'planner',taskId:100,businessKind:'planner',businessId,cwd:dir,plannerReads};
   const tools=await assembleTools(pool!,['node_detail','read_nodes'],ctx,{});
   return createHostedSession(pool!,config,{kind:'planner',taskId:100,businessId,provider:'profile-'+profile,profileBinding:true,cwd:dir,
    systemPrompt:'Read only the supplied synthetic node fixtures through the available read tools.',customTools:tools,customToolsOnly:true,freshContext:true,plannerReads,plannerFrame});
  }
  host=await session('planner-read-wire-one');await host.session.prompt(plannerFrame.text+'\nRead synthetic fixtures and compare repeated reads.');await host.flushEvents();
  assert.equal(host.modelFailure,undefined);assert.equal(mock.state.calls.length,7,'six actual Pi tool calls plus the final response');
  const bodies=mock.state.calls.map(call=>call.body as Row),first=toolResult(bodies[1],'toolu_1')!;
  assert.equal(first.payload.detail,detail);assert.equal(first.unchanged,false);assert.match(version,/^planner-read-v1:[a-f0-9]{64}$/);
  const conditional=toolResult(bodies[2],'toolu_2')!;
  assert.equal(conditional.unchanged,true);assert.equal(conditional.read_version,version);assert.equal(conditional.body_in_current_context,true);assert.equal(conditional.payload,undefined,'real provider receives a conditional reference only after the full body was delivered');
  const forced=toolResult(bodies[3],'toolu_3')!;
  assert.equal(forced.unchanged,false);assert.equal(forced.payload.detail,detail,'force_full survives the final provider projection');
  const repeated=toolResult(bodies[4],'toolu_4')!;
  assert.equal(repeated.unchanged_duplicate,true);assert.equal(repeated.same_as_tool_call_id,'toolu_1');
  assert.equal(toolResult(bodies[4],'toolu_1')!.payload.detail,detail,'the referenced complete body remains in the same actual provider request');
  assert.equal(toolResult(bodies[4],'toolu_3')!.payload.detail,detail,'the explicitly forced second full copy remains available');
  const batch=toolResult(bodies[5],'toolu_5')!;
  assert.deepEqual(batch.nodes.map((node:Row)=>node.status),['full','full']);assert.equal(batch.nodes[0].node.payload.detail,detail);assert.equal(batch.nodes[1].node.payload.detail,'SECOND_FULL_WIRE_BODY '+detail);
  const conditionalBatch=toolResult(bodies[6],'toolu_6')!;
  assert.deepEqual(conditionalBatch.nodes.map((node:Row)=>node.status),['unchanged','unchanged'],'batch reads use the same tracker actually synchronized by session-host');
  assert.equal(toolResult(bodies[6],'toolu_5')!.nodes[1].node.payload.detail,'SECOND_FULL_WIRE_BODY '+detail,'batch conditional references retain their complete wire anchor');
  const audit=(await pool.query("SELECT tool_key,result,is_error,native_tool_call_id FROM tool_calls WHERE business_id='planner-read-wire-one' ORDER BY id")).rows;
  assert.deepEqual(audit.map(row=>row.tool_key),['node_detail','node_detail','node_detail','node_detail','read_nodes','read_nodes']);assert.ok(audit.every(row=>!row.is_error&&row.native_tool_call_id));
  assert.deepEqual(audit[3].result,audit[0].result,'request-only projection does not mutate the stored original read result');
  assert.equal(audit[3].result.payload.detail,detail);assert.equal(audit[3].result.unchanged_duplicate,undefined);
  assert.ok((await pool.query("SELECT 1 FROM business_events WHERE business_id='planner-read-wire-one' AND event_type='planner_context_projection'")).rowCount);
  assert.ok(host.session.messages.some(message=>text((message as Row).content).includes(plannerFrame.text)),'the complete frame was originally in native history');
  mode='summarize';host.session.settingsManager.applyOverrides({compaction:{keepRecentTokens:1}});
  const compacted=await host.session.compact('Summarize these synthetic reads with the marker only.');
  assert.ok(compacted.summary.includes('COMPACTION_SUMMARY_MARKER'));
  assert.ok(host.session.sessionManager.getBranch().some(entry=>entry.type==='compaction'),'use the public SDK compaction path, without replacing native messages');
  assert.equal(host.session.messages.some(message=>text((message as Row).content).includes(plannerFrame.text)),false,'native compaction removed the complete original frame');
  assert.equal(JSON.stringify(host.session.messages).includes(detail),false,'native compaction removed the original complete read anchors');
  const compactedCalls=mock.state.calls.length;mode='after_compaction';continuation=0;
  await host.session.prompt('COMPACTION_SUMMARY_MARKER. Continue reading the known version '+version+'.');await host.flushEvents();
  assert.equal(mock.state.calls.length,compactedCalls+2);assert.equal(host.modelFailure,undefined);
  const restoredRequest=mock.state.calls[compactedCalls]!.body as Row;
  assert.ok(restoredRequest.messages.some((message:Row)=>text(message.content).includes(plannerFrame.text)),'the actual provider request restores the entire host-owned frame, not only its marker');
  const afterCompaction=toolResult(mock.state.calls[compactedCalls+1]!.body,'toolu_'+(compactedCalls+1))!;
  assert.equal(afterCompaction.unchanged,false);assert.equal(afterCompaction.payload.detail,detail,'compacted-away read bodies must be sent in full despite a known version');
  assert.ok((await pool.query("SELECT 1 FROM business_events WHERE business_id='planner-read-wire-one' AND event_type='planner_context_restored'")).rowCount);
  const originalAudit=(await pool.query("SELECT tool_key,result,is_error,native_tool_call_id FROM tool_calls WHERE business_id='planner-read-wire-one' ORDER BY id LIMIT 6")).rows;
  assert.deepEqual(originalAudit,audit,'SDK compaction and frame restoration never rewrite the original tool results');
  await host.dispose();host=undefined;mode='fresh';continuation=0;const freshCalls=mock.state.calls.length;
  host=await session('planner-read-wire-fresh');await host.session.prompt('The known version is '+version+'; read the node in this fresh context.');await host.flushEvents();
  assert.equal(mock.state.calls.length,freshCalls+2);assert.equal(host.modelFailure,undefined);
  const newBody=toolResult(mock.state.calls[freshCalls+1]!.body,'toolu_'+(freshCalls+1))!;
  assert.equal(newBody.read_version,version,'the actual database node is unchanged across sessions');assert.equal(newBody.unchanged,false);assert.equal(newBody.payload.detail,detail,'a known version from another session cannot suppress an undelivered body');
  assert.equal(Number((await pool.query("SELECT count(*) AS n FROM exploration_nodes WHERE task_id=100 AND kind='intent'")).rows[0].n),0);
  assert.equal(Number((await pool.query("SELECT count(*) AS n FROM task_hypotheses WHERE task_id=100")).rows[0].n),0,'pure reads neither schedule nor accept hypotheses');
 }finally{
  await host?.dispose();resetPiRuntime();mock.server.closeAllConnections();await new Promise<void>(resolve=>mock.server.close(()=>resolve()));
  await pool?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();
  assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir())+path.sep));await rm(dir,{recursive:true,force:true});
 }
});
