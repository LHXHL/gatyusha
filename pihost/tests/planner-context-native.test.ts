/** Exercise the real TaskEngine -> Pi -> local model wire, without target traffic. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {AgentsService} from '../src/domains/agents/service.ts';
import {AssetsService} from '../src/domains/assets/service.ts';
import {FindingsService} from '../src/domains/findings/service.ts';
import {InterceptService} from '../src/domains/intercept/service.ts';
import {TaskService,TaskEngine} from '../src/domains/tasks/index.ts';
import {resetPiRuntime} from '../src/pi/session-host.ts';
import {LlmService} from '../src/domains/llm/service.ts';
import {startMockAnthropic} from './fixtures/mock-anthropic.ts';

type WireBody=Record<string,any>;
const catalogueMarker='完整事实目录索引（可精确定位和全量分页遍历）：';
function plannerText(body:WireBody):string{
 if(!body.tools?.some((tool:any)=>tool.name==='prove_goal'))return '';
 return (body.messages??[]).filter((message:any)=>message.role==='user')
  .flatMap((message:any)=>typeof message.content==='string'?[{type:'text',text:message.content}]:message.content??[])
  .filter((block:any)=>block.type==='text').map((block:any)=>String(block.text??''))
  .find((text:string)=>text.includes(catalogueMarker+'\n'))??'';
}
function readSection(text:string,marker:string):any{
 const rest=text.split(marker+'\n')[1];assert.ok(rest,marker+' must reach the provider');
 return JSON.parse(rest.split('\n')[0]!);
}
function toolResults(body:WireBody,name:string):{input:any;value:any}[]{
 const blocks=(body.messages??[]).flatMap((message:any)=>Array.isArray(message.content)?message.content:[]);
 const uses=new Map(blocks.filter((block:any)=>block.type==='tool_use'&&block.name===name).map((block:any)=>[block.id,block.input]));
 return blocks.filter((block:any)=>block.type==='tool_result'&&uses.has(block.tool_use_id)).map((block:any)=>{
  assert.ok(!block.is_error,name+' must execute successfully through Pi');
  const text=typeof block.content==='string'?block.content:(block.content??[]).filter((part:any)=>part.type==='text').map((part:any)=>part.text).join('');
  return {input:uses.get(block.tool_use_id),value:JSON.parse(text)};
 });
}
async function until(check:()=>Promise<boolean>,message:string,ms=45_000):Promise<void>{
 const end=Date.now()+ms;
 while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,60));}
 assert.fail(message);
}

test('real Planner retains old facts, rotates history and retries an unacknowledged failed snapshot',async()=>{
 const base=loadConfig();assert.match(new URL(base.database.dsn).pathname,/test/i);
 const schema='planner_context_native_'+process.pid+'_'+Date.now();
 const dir=await mkdtemp(path.join(tmpdir(),'gatyusha-planner-context-native-'));
 const admin=new Pool({connectionString:base.database.dsn});
 let pool:Pool|undefined,engine:TaskEngine|undefined;
 let seeded:number[]=[];
 const catalogues=new Map<string,Map<number,any>>(),fullFacts=new Map<string,Map<number,any>>();
 const mockOptions:NonNullable<Parameters<typeof startMockAnthropic>[1]>={marker:'PLANNER_CONTEXT_LOCAL_ONLY',streamError:undefined,tool:(body:WireBody)=>{
  const text=plannerText(body);if(!text||mockOptions.streamError)return;
  const summary=readSection(text,catalogueMarker),pages=toolResults(body,'context_catalogue'),facts=toolResults(body,'read_context_fact');
  const received=catalogues.get(summary.snapshot_id)??new Map<number,any>();catalogues.set(summary.snapshot_id,received);
  // Later wire requests may replace an already-delivered result with an exact
  // reference. Preserve the full result observed on its first provider delivery.
  for(const page of pages)if(Array.isArray(page.value.items))received.set(Number(page.input.after??0),page.value);
  const details=fullFacts.get(summary.snapshot_id)??new Map<number,any>();fullFacts.set(summary.snapshot_id,details);
  for(const fact of facts)if(fact.value.status==='full'&&fact.value.payload)details.set(Number(fact.input.id),fact.value);
  const last=[...received.entries()].sort((a,b)=>a[0]-b[0]).at(-1)?.[1];
  if(!last||last.has_more)return {name:'context_catalogue',input:{after:last?.next_after??0,limit:100}};
  for(const id of [seeded[0],seeded.at(-1)])if(id&&!details.has(id))return {name:'read_context_fact',input:{id}};
 }};
 const mock=await startMockAnthropic(0,mockOptions);
 try{
  await admin.query('CREATE SCHEMA '+schema);
  pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});
  await runMigrations(pool);
  await mkdir(path.join(dir,'agent'));
  await writeFile(path.join(dir,'agent/models.json'),'{"providers":{}}');
  const config={...base,dataDir:dir,pi:{...base.pi,agentDir:path.join(dir,'agent'),modelsPath:path.join(dir,'agent/models.json')}};
  await pool.query("UPDATE strategic_settings SET config=jsonb_set(config,'{enabled}','false')");
  const dlq=path.join(dir,'dlq.jsonl'),agents=new AgentsService(pool,dlq);
  engine=new TaskEngine(pool,config,{agents,assets:new AssetsService(pool,dlq),findings:new FindingsService(pool,dlq),intercept:new InterceptService(pool,dlq),settingsConsumers:null,mcp:null});
  await engine.adaptive.seed();
  const llm=new LlmService(pool,dlq,config.pi.modelsPath);
  const profile=await llm.createProfile({name:'planner-context-local',model:'mock-1',format:'anthropic',base_url:'http://127.0.0.1:'+(mock.server.address() as {port:number}).port,api_key:'fixture'});
  await llm.activate(Number(profile.profile!.id));await llm.compileToPiRuntime();resetPiRuntime();
  const tasks=new TaskService(pool,dlq,()=>{});
  const created=await tasks.create({name:'Planner context controlled fixture',goal:'Keep every recorded observation available and leave the unmet goal unresolved',queued:true});
  assert.equal(created.ok,true);if(!created.ok)throw new Error(created.error);
  const taskId=Number(created.task.id),explorationId=Number(created.task.exploration_id);
  await pool.query("INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload) VALUES($1,$2,'goal','open',$3::jsonb)",[taskId,explorationId,JSON.stringify({text:'The requested fixture outcome has not been established'})]);
  seeded=(await pool.query(`INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload)
   SELECT $1,$2,'fact','confirmed',jsonb_build_object('summary','HISTORY_CATALOGUE_'||n::text,'confidence','inferred',
    'detail','HISTORY_DETAIL_'||n::text||':'||repeat('archived local observation; conditions remain relevant. ',60))
   FROM generate_series(1,286)n RETURNING id`,[taskId,explorationId])).rows.map(row=>Number(row.id));
  const count=async(event:string)=>Number((await pool!.query("SELECT count(*) FROM business_events WHERE business_kind='task' AND business_id=$1 AND event_type=$2",[String(taskId),event])).rows[0].count);
  const state=async()=>((await pool!.query('SELECT revision,manifest,history_cursor,history_ceiling FROM task_planner_context WHERE task_id=$1',[taskId])).rows[0]);
  const wire=()=>mock.state.calls.map(call=>plannerText(call.body??{})).filter(Boolean);
  const add=async(label:string)=>Number((await pool!.query("INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload) VALUES($1,$2,'fact','confirmed',$3::jsonb) RETURNING id",[taskId,explorationId,JSON.stringify({summary:label,confidence:'inferred',detail:'Controlled fixture metadata only'})])).rows[0].id);
  await pool.query('UPDATE tasks SET queued=false,modeling_initialized=true WHERE id=$1',[taskId]);
  await engine.launch(taskId);
  await until(async()=>await count('planner_done')>=1,'the first actual Planner round must finish');
  const first=wire()[0]!;
  const firstCatalogue=readSection(first,catalogueMarker);
  assert.ok(firstCatalogue.total>=286);assert.equal(firstCatalogue.directory_mode,'indexed');
  assert.equal(firstCatalogue.complete_directory_retained,true);assert.equal(firstCatalogue.read.tool,'context_catalogue');
  assert.ok(!('items'in firstCatalogue),'the initial provider frame contains a directory handle instead of every historical catalogue row');
  const firstPages=[...catalogues.get(firstCatalogue.snapshot_id)!.values()];
  assert.equal(firstPages.length,Math.ceil(firstCatalogue.total/100),'the actual model must paginate the entire fact directory');
  assert.equal(firstPages.at(-1)!.has_more,false);
  const firstIds=firstPages.flatMap(page=>page.items.map((item:any)=>Number(item.id)));
  assert.equal(firstIds.length,firstCatalogue.total);assert.equal(new Set(firstIds).size,firstIds.length);
  assert.deepEqual(firstIds.filter(id=>seeded.includes(id)),seeded,'Pi tool results reaching the provider must enumerate all 286 seeded facts without omissions or duplicates');
  const oldest=fullFacts.get(firstCatalogue.snapshot_id)!.get(seeded[0]!);
  assert.equal(oldest.status,'full');assert.match(oldest.payload.detail,/^HISTORY_DETAIL_1:/,'the oldest full original evidence remains readable');
  assert.equal(fullFacts.get(firstCatalogue.snapshot_id)!.get(seeded.at(-1)!).status,'full');
  const firstState=await state();assert.ok(firstState);

  const newest=await add('NEW_OBSERVATION_AFTER_FULL_CATALOGUE');engine.notify(taskId);
  await until(async()=>await count('planner_done')>=2,'a new observation must wake another Planner round');
  const second=wire().find(text=>readSection(text,catalogueMarker).changed_ids.includes(newest))!;
  assert.ok(second);
  const catalogue=readSection(second,catalogueMarker),history=readSection(second,'历史复查：');
  assert.equal(catalogue.total,firstCatalogue.total+1);
  const secondIds=[...catalogues.get(catalogue.snapshot_id)!.values()].flatMap(page=>page.items.map((item:any)=>Number(item.id)));
  assert.deepEqual(secondIds,[...firstIds,newest],'incremental rounds must retain a fully traversable old and new fact directory');
  assert.ok(history.changed_ids.includes(newest));
  assert.ok(history.rotating_ids.some((id:number)=>seeded.includes(Number(id))),'old facts must receive a history review opportunity');
  assert.ok(second.length<286*60*'archived local observation; conditions remain relevant. '.length/2,'the wire must avoid retransmitting every old detail body');
  const acknowledged=await state();assert.ok(Number(acknowledged.revision)>Number(firstState.revision));

  // A length stop may legitimately compact and recover inside Pi. Inject a real
  // terminal stream error after output instead, so the failed round stays failed.
  mockOptions.streamError={type:'invalid_request_error',message:'400: controlled local fixture stream failure'};
  const failedFact=await add('OBSERVATION_DURING_FAILED_PLANNING');engine.notify(taskId);
  await until(async()=>{
   if(await count('planner_error')<1)return false;
   const recovery=(await pool!.query('SELECT strategy,last_outcome FROM task_planner_recovery WHERE task_id=$1',[taskId])).rows[0];
   return recovery?.last_outcome==='error';
  },'the failed native round must finish scheduling recovery without acknowledging its snapshot');
  assert.equal(String((await state()).revision),String(acknowledged.revision),'failed planning must not acknowledge the fact snapshot');
  assert.equal(String((await state()).history_cursor),String(acknowledged.history_cursor),'failed planning must not advance history rotation');
  assert.equal(String((await state()).history_ceiling),String(acknowledged.history_ceiling),'failed planning must not advance the historical review cycle');
  assert.equal((await tasks.get(taskId))!.status,'running','context optimization must not finish an unmet task');
  assert.equal((await pool.query("SELECT count(*)::int n FROM exploration_nodes WHERE task_id=$1 AND kind='goal' AND state='met'",[taskId])).rows[0].n,0);

  mockOptions.streamError=undefined;
  const wakeFact=await add('OBSERVATION_WAKING_FAILED_SNAPSHOT');engine.notify(taskId);
  await until(async()=>await count('planner_done')>=3,'Planner must continue after the failed snapshot');
  const recovered=wire().find(text=>{
   const h=readSection(text,'历史复查：');return h.changed_ids.includes(failedFact)&&h.changed_ids.includes(wakeFact);
  });
  assert.ok(recovered,'recovery must include facts that the failed round never acknowledged');
  assert.equal((await tasks.get(taskId))!.status,'running','successfully reading context is not goal completion');
  assert.equal(await count('task_done'),0);

 }finally{
  await engine?.shutdown();await resetPiRuntime();
  mock.server.closeAllConnections();await new Promise<void>(resolve=>mock.server.close(()=>resolve()));
  await pool?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();
  await rm(dir,{recursive:true,force:true});
 }
});
