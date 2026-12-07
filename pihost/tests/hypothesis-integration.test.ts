import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {ExplorationService} from '../src/domains/exploration/service.ts';
import {registerGraphTools} from '../src/domains/exploration/tools.ts';
import {TaskHypotheses} from '../src/domains/tasks/hypotheses.ts';
import {TaskService} from '../src/domains/tasks/service.ts';
import {TaskArchives} from '../src/domains/tasks/archives.ts';
import {isExecutionEvidenceTool} from '../src/storage/tool-receipt.ts';

test('hypotheses cannot bypass existing graph entrypoints, tool contracts or archive lifecycle',async t=>{
 const config=loadConfig();assert.match(new URL(config.database.dsn).pathname,/test/i);
 const admin=new Pool({connectionString:config.database.dsn}),schema=`hypothesis_integration_${process.pid}_${Date.now()}`;
 await admin.query(`CREATE SCHEMA ${schema}`);
 const pool=new Pool({connectionString:config.database.dsn,options:`-c search_path=${schema}`}),dir=await mkdtemp(path.join(tmpdir(),'gatyusha-hypothesis-integration-'));
 try{
  await runMigrations(pool);const graph=new ExplorationService(pool),tasks=new TaskService(pool,path.join(dir,'dlq'),()=>{}),hypotheses=new TaskHypotheses(pool);
  const goal='Verify the local controlled fixture';
  const input={statement:'The controlled fixture exposes a measurable result',context_key:'fixture-context',validation_plan:'Observe a baseline, exercise the fixture and check a negative control',acceptance_criteria:'The expected result is observed with supporting control',rejection_criteria:'The expected result is absent in this tested context',request_quote:goal};
  const task=async()=>{const r=await tasks.create({name:'hypothesis integration',goal,queued:true});assert.ok(r.ok);const id=Number(r.task.id);await pool.query("UPDATE tasks SET status='running',queued=false,modeling_initialized=true WHERE id=$1",[id]);await graph.ensure(id);return id;};
  await t.test('new tools and optional structured inputs are installed without treating dispatch as execution',async()=>{
   registerGraphTools(pool,graph,()=>{});
   for(const key of ['record_hypothesis','list_hypotheses','dispatch_hypothesis','submit_hypothesis_result']){
    const row=(await pool.query('SELECT schema,agents FROM tools WHERE key=$1',[key])).rows[0];assert.ok(row?.schema.properties);
    assert.equal((await pool.query('SELECT 1 FROM tool_defaults WHERE key=$1',[key])).rowCount,1);
    assert.equal(isExecutionEvidenceTool(key),false);
   }
   const worker=(await pool.query("SELECT agents FROM tools WHERE key='submit_hypothesis_result'")).rows[0].agents;assert.deepEqual(worker,['worker']);
   for(const key of ['add_intent','record_fact'])assert.ok((await pool.query('SELECT schema FROM tools WHERE key=$1',[key])).rows[0].schema.properties.validation_hypothesis);
  });
  await t.test('legacy add_intent hypothesis becomes canonical pending work and repeated plans remain one owner',async()=>{
   const id=await task(),p={summary:'Controlled validation plan',hypothesis:'The fixture has the stated property',test_key:'fixture-legacy',stop_condition:'Compare the actual observations and control'};
   const first=await graph.submitIntent(id,p),again=await graph.submitIntent(id,p);assert.equal(again.id,first.id);
   const rows=await hypotheses.list(id);assert.equal(rows.items.length,1);assert.equal(Number(rows.items[0].assigned_intent_id),first.id);assert.equal(rows.items[0].state,'pending');
   await pool.query("UPDATE task_hypotheses SET state='resolved',result='{}'::jsonb WHERE task_id=$1",[id]);
   await pool.query("UPDATE exploration_nodes SET state='done' WHERE id=$1",[first.id]);
   const stale=await graph.submitIntent(id,p);assert.equal(stale.next_action,'dispatch_hypothesis');assert.equal(stale.resume_required,true);
  });
  await t.test('structured hypothesis dedup rolls back an unnecessary second intent and its activity',async()=>{
   const id=await task(),first=await graph.submitIntent(id,{summary:'First wrapper',validation_hypothesis:input}),again=await graph.submitIntent(id,{summary:'Second wrapper',validation_hypothesis:input});
   assert.equal(again.id,first.id);assert.equal(again.outcome,'reused');
   assert.equal((await pool.query("SELECT count(*)::int n FROM exploration_nodes WHERE task_id=$1 AND kind='intent'",[id])).rows[0].n,1);
   assert.equal((await hypotheses.list(id)).items.length,1);
  });
  await t.test('fact handoff captures a hypothesis, whose mirror cannot be resolved through the generic tool',async()=>{
   const id=await task(),fact=await graph.recordFact(id,{summary:'Controlled observed clue',confidence:'observed',evidence:'local fixture observation',validation_hypothesis:input},'mainagent');
   const list=await hypotheses.list(id);assert.equal(list.items.length,1);
   await assert.rejects(graph.resolveFollowUp(id,Number(list.items[0].fact_id),'The old generic resolver must not bypass acceptance',[fact]),/submit_hypothesis_result/);
   assert.equal((await hypotheses.list(id)).items[0].state,'pending');
  });
  await t.test('previously queued legacy hypothesis is captured on its actual Worker claim only once',async()=>{
   const id=await task(),eid=(await pool.query('SELECT exploration_id FROM tasks WHERE id=$1',[id])).rows[0].exploration_id;
   const owner=Number((await pool.query(`INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,attempts,claimed_at,title,payload)
    VALUES($1,$2,'intent','running',1,clock_timestamp(),'legacy',$3::jsonb) RETURNING id`,[id,eid,JSON.stringify({summary:'Legacy controlled check',hypothesis:'The fixture has a measurable condition',stop_condition:'Check baseline and control'})])).rows[0].id);
   await graph.captureClaimedHypothesis(id,owner);await graph.captureClaimedHypothesis(id,owner);
   const list=await hypotheses.list(id,owner);assert.equal(list.items.length,1);assert.equal(list.items[0].assignment_state,'running');
  });
  await t.test('a new hypothesis is not swallowed by an older completed or paused plan with the same summary',async()=>{
   for(const state of ['done','paused']){
    const id=await task(),old=await graph.submitIntent(id,{summary:'Existing wrapper',test_key:'same-key'});
    await pool.query('UPDATE exploration_nodes SET state=$2 WHERE id=$1',[old.id,state]);
    const fresh=await graph.submitIntent(id,{summary:'Existing wrapper',test_key:'same-key',validation_hypothesis:input});
    assert.notEqual(fresh.id,old.id);assert.equal(fresh.state,'open');
    assert.equal((await hypotheses.list(id)).items.length,1);
    assert.equal((await pool.query('SELECT state FROM exploration_nodes WHERE id=$1',[old.id])).rows[0].state,state);
   }
  });
  await t.test('structured questions prepared before startup survive in the queued payload and are captured on claim',async()=>{
   const r=await tasks.create({name:'precreated hypothesis',goal,queued:true});assert.ok(r.ok);const id=Number(r.task.id);await graph.ensure(id);
   const owner=await graph.submitIntent(id,{summary:'Precreated structured check',validation_hypothesis:input});
   assert.deepEqual((await pool.query('SELECT payload FROM exploration_nodes WHERE id=$1',[owner.id])).rows[0].payload.validation_hypothesis,input);
   assert.equal((await hypotheses.list(id)).items.length,0);
   await pool.query("UPDATE tasks SET status='running',queued=false WHERE id=$1",[id]);
   await pool.query("UPDATE exploration_nodes SET state='running',attempts=1,claimed_at=clock_timestamp() WHERE id=$1",[owner.id]);
   await graph.captureClaimedHypothesis(id,owner.id);assert.equal((await hypotheses.list(id,owner.id)).items.length,1);
  });
  await t.test('semantic legacy surfaces remain validation context without becoming an invalid HTTP target',async()=>{
   const id=await task(),owner=await graph.submitIntent(id,{summary:'Check a controlled business condition',hypothesis:'The business condition is measurable',validation_contract:{surface:'业务对象状态',action:'observe a controlled state',invariant:'the expected state remains consistent',identity_context:'local fixture'}});
   const h=(await hypotheses.list(id)).items[0];assert.equal(h.surface,'');
   assert.equal((await pool.query('SELECT payload FROM exploration_nodes WHERE id=$1',[owner.id])).rows[0].payload.validation_contract.surface,'业务对象状态');
  });
  await t.test('archive and restore preserve hypothesis identity, unresolved work and exact graph ownership',async()=>{
   const id=await task(),h=await hypotheses.record(id,input,{taskId:id,agentKey:'planner'}),before=(await pool.query('SELECT * FROM task_hypotheses WHERE id=$1',[h.id])).rows[0];
   await pool.query("UPDATE tasks SET status='done',completed_at=now() WHERE id=$1",[id]);
   const archives=new TaskArchives(pool,dir,{isTaskRunning:()=>false,abortTask:()=>{},drainSide:async()=>{}});
   const archive=await archives.queue(id);await archives.runOne();assert.equal((await archives.get(Number(archive.id)))?.state,'ready');
   assert.equal((await pool.query('SELECT 1 FROM task_hypotheses WHERE task_id=$1',[id])).rowCount,0);
   await archives.queueRestore(Number(archive.id));await archives.runOne();
   assert.ok(!await archives.get(Number(archive.id)),'successful restore removes its archive job');
   assert.deepEqual((await pool.query('SELECT * FROM task_hypotheses WHERE id=$1',[h.id])).rows[0],before);
   const restored=(await hypotheses.list(id)).items[0];assert.equal(Number(restored.assigned_intent_id),h.assigned_intent_id);assert.equal(Number(restored.fact_id),h.fact_id);assert.equal(restored.state,'pending');
  });
 }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();await rm(dir,{recursive:true,force:true});}
});
