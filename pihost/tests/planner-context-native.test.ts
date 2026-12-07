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
function plannerText(body:WireBody):string{
 if(!body.tools?.some((tool:any)=>tool.name==='prove_goal'))return '';
 return (body.messages??[]).filter((message:any)=>message.role==='user')
  .flatMap((message:any)=>typeof message.content==='string'?[{type:'text',text:message.content}]:message.content??[])
  .filter((block:any)=>block.type==='text').map((block:any)=>String(block.text??''))
  .find((text:string)=>text.includes('完整事实目录：\n'))??'';
}
function readSection(text:string,marker:string):any{
 const rest=text.split(marker+'\n')[1];assert.ok(rest,marker+' must reach the provider');
 return JSON.parse(rest.split('\n')[0]!);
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
 const mockOptions={marker:'PLANNER_CONTEXT_LOCAL_ONLY',streamError:undefined as {type:string;message:string}|undefined};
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
  const seeded=(await pool.query(`INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload)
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
  const firstCatalogue=readSection(first,'完整事实目录：');
  assert.ok(firstCatalogue.items.some((item:any)=>Number(item.id)===seeded[0]),'oldest fact remains globally visible');
  assert.ok(firstCatalogue.items.some((item:any)=>Number(item.id)===seeded.at(-1)),'last historical fact remains visible');
  assert.ok(firstCatalogue.total>=286);
  const firstState=await state();assert.ok(firstState);

  const newest=await add('NEW_OBSERVATION_AFTER_FULL_CATALOGUE');engine.notify(taskId);
  await until(async()=>await count('planner_done')>=2,'a new observation must wake another Planner round');
  const second=wire().find(text=>readSection(text,'完整事实目录：').items.some((item:any)=>Number(item.id)===newest))!;
  assert.ok(second);
  const catalogue=readSection(second,'完整事实目录：'),history=readSection(second,'历史复查：');
  assert.ok(catalogue.items.some((item:any)=>Number(item.id)===seeded[0]),'incremental rounds must not remove old facts');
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
