import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {ExplorationService} from '../src/domains/exploration/service.ts';
import {TaskHypotheses,pendingHypotheses} from '../src/domains/tasks/hypotheses.ts';
import {completionRevision,getCompletionReview,confirmCompletionReview,type CompletionReviewContext} from '../src/domains/tasks/completion-review.ts';
import {submitWorkerResult,completeWorkerIntent,markWorkerIncomplete,markWorkerBudgetBlocked} from '../src/domains/tasks/worker-completion.ts';
import {completeAchievedTask} from '../src/domains/tasks/completion.ts';
import {requestDiscoveryFinish,finishDiscoveryIfReady} from '../src/domains/tasks/continuous.ts';
import {EfficiencySupervisor,efficiencyDecision,efficiencyOptions} from '../src/domains/tasks/efficiency.ts';

test('unaccepted hypotheses prevent idle heuristics from replacing verification while hard budgets still apply',()=>{
 const options=efficiencyOptions({idleSeconds:1,emptyRounds:1,maxModelCalls:5});
 const state={progress_signature:'same',plan_signature:'same',round_progress:'same',empty_rounds:5,last_progress_at:'2020-01-01',last_tick_at:'2020-01-01',active_seconds:0,base_calls:0,base_output:0,paused_reason:null};
 const sample={progress:'same',revision:'same',active:0,approvals:0,calls:0,output:0,pendingHypotheses:1};
 assert.equal(efficiencyDecision(state,sample,options,Date.now()),null);
 assert.equal(efficiencyDecision(state,{...sample,pendingHypotheses:0},options,Date.now()),'no_new_evidence');
 assert.equal(efficiencyDecision(state,{...sample,calls:5},options,Date.now()),'model_call_budget');
});

test('execution hypotheses gate Worker acceptance and ordinary or continuous task completion',{timeout:90000},async t=>{
 const dsn=process.env.GATYUSHA_POC_TEST_DSN??loadConfig().database.dsn;
 assert.match(new URL(dsn).pathname,/test/i,'requires an isolated test database');
 const schema=`hypothesis_gates_${process.pid}_${Date.now()}`,admin=new Pool({connectionString:dsn});
 let pool:Pool|undefined;
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);pool=new Pool({connectionString:dsn,options:`-c search_path=${schema}`});await runMigrations(pool);
  const graph=new ExplorationService(pool),hypotheses=new TaskHypotheses(pool),supervisor=new EfficiencySupervisor(pool);
  const goalText='Check the local controlled hypothesis fixture at http://fixture.invalid/hypothesis';
  async function fixture(){
   const taskId=Number((await pool!.query('INSERT INTO tasks(name,goal,status,original_request) VALUES($1,$2,\'created\',$3::jsonb) RETURNING id',['local hypothesis gate',goalText,JSON.stringify({kind:'human',text:goalText})])).rows[0].id);
   await graph.ensure(taskId);
   const exploration=(await pool!.query('SELECT exploration_id FROM tasks WHERE id=$1',[taskId])).rows[0].exploration_id;
   const goal=await graph.addGoal(taskId,{text:'controlled hypothesis result'});
   const intent=await graph.addIntent(taskId,{summary:'inspect controlled local response'});
   await pool!.query("UPDATE tasks SET status='running',paused=false,queued=false WHERE id=$1",[taskId]);
   await pool!.query("UPDATE exploration_nodes SET state='running',attempts=1,claimed_at=clock_timestamp() WHERE id=$1",[intent]);
   const goalProof=await graph.recordFact(taskId,{summary:'controlled goal basis',confidence:'observed',evidence:'local fixture goal marker',intent_id:intent});
   await graph.proveGoal(taskId,goal,goalProof);
   return {taskId,exploration,goal,intent,goalProof};
  }
  type Fixture=Awaited<ReturnType<typeof fixture>>;
  const ctx=(f:Fixture)=>({taskId:f.taskId,intentId:f.intent,agentKey:'worker'});
  async function record(f:Fixture){return hypotheses.record(f.taskId,{statement:'The controlled marker changes under this input',context_key:'local-fixture',validation_plan:'Read baseline, proof and negative control from the controlled local fixture',acceptance_criteria:'The proof marker changes while the negative control is unchanged',rejection_criteria:'The proof marker remains unchanged under the recorded conditions',surface:'http://fixture.invalid/hypothesis',request_quote:goalText},ctx(f));}
  async function receipt(f:Fixture,executionMs:number|null=0){return Number((await pool!.query(`INSERT INTO tool_calls(business_kind,business_id,tool_key,params,result,execution_ms,ts,finished_at)
   VALUES('worker',$1,'http_request',$2::jsonb,$3::jsonb,$4,clock_timestamp(),clock_timestamp()) RETURNING id`,[`task-${f.taskId}-intent-${f.intent}`,JSON.stringify({url:'http://fixture.invalid/hypothesis'}),JSON.stringify({status:200,body:'controlled result'}),executionMs])).rows[0].id);}
  async function measured(f:Fixture,label:string){return graph.recordFact(f.taskId,{summary:label,confidence:'observed',evidence:'Controlled local observation: '+label,intent_id:f.intent});}
  async function submitWorker(f:Fixture,outcome:'complete'|'blocked'='complete',evidenceIds=[f.goalProof]){
   const c=await pool!.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[f.taskId]);
    const result=await submitWorkerResult(c,f.taskId,f.intent,{outcome,summary:'Controlled local observation has been saved',acceptance:outcome==='complete'?'All assigned local acceptance checks were observed':'',evidence_ids:evidenceIds,...(outcome==='blocked'?{blockers:'The independently measured fixture prerequisite is unavailable'}:{})});
    await c.query('COMMIT');return result;
   }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
  async function accept(f:Fixture,h:any){
   const executions=[await receipt(f),await receipt(f),await receipt(f)],baseline=await measured(f,'baseline'),proof=await measured(f,'proof'),control=await measured(f,'negative control');
   await hypotheses.submit(f.taskId,{hypothesis_id:Number(h.id),revision:Number(h.revision),verdict:'confirmed',summary:'The local controlled assertion was observed with a negative control',execution_ids:executions,baseline_id:baseline,proof_id:proof,control_id:control},ctx(f));
   return {baseline,proof,control};
  }
  function confirmation(review:CompletionReviewContext,evidence:number){return {token:review.token!,reason:'The original local request and all execution hypotheses have been reviewed',evidence_ids:[evidence],goal_reviews:review.goals.map(goal=>({goal_id:Number(goal.id),request_quote:goalText,acceptance:'The controlled current observation meets this local requested result',evidence_ids:[evidence],unresolved_items:[]}))};}

  await t.test('queued or merely registered hypotheses cannot make Worker complete; execution and accepted result can',async()=>{
   const f=await fixture(),h=await record(f);
   await assert.rejects(submitWorker(f),/假设|hypothes/i);
   assert.equal((await pendingHypotheses(pool!,f.taskId)).length,1);
   const preflight=await receipt(f,null),baseline=await measured(f,'preflight baseline'),proof=await measured(f,'preflight proof'),control=await measured(f,'preflight control');
   await assert.rejects(hypotheses.submit(f.taskId,{hypothesis_id:Number(h.id),revision:Number(h.revision),verdict:'confirmed',summary:'A preflight result cannot establish execution',execution_ids:[preflight],baseline_id:baseline,proof_id:proof,control_id:control},ctx(f)),/执行|回执|execution/i);
   const accepted=await accept(f,h),done=await submitWorker(f,'complete',[accepted.proof]);
   assert.equal(await completeWorkerIntent(pool!,f.taskId,f.intent,done),true);
   const review=await getCompletionReview(pool!,f.taskId);assert.deepEqual(review.pending_hypotheses,[]);
   await confirmCompletionReview(pool!,f.taskId,confirmation(review,f.goalProof));
   assert.equal(await completeAchievedTask(pool!,f.taskId),true);
  });
  await t.test('a hypothesis arriving after a Worker result blocks its final atomic acceptance',async()=>{
   const f=await fixture(),done=await submitWorker(f);await record(f);
   assert.equal(await completeWorkerIntent(pool!,f.taskId,f.intent,done),false);
   assert.equal((await pool!.query('SELECT state FROM exploration_nodes WHERE id=$1',[f.intent])).rows[0].state,'running');
   await markWorkerBudgetBlocked(pool!,f.taskId,f.intent,{reason:'max_turns',settled:true,mainTurns:1,settlementTurns:1});
   const pending=await pendingHypotheses(pool!,f.taskId);assert.equal(pending.length,1);assert.notEqual(pending[0]!.state,'resolved');
   assert.equal(await completeAchievedTask(pool!,f.taskId),false);
  });
  await t.test('canonical pending hypotheses survive forged resolved follow-up mirrors and invalidate completed challenges',async()=>{
   const f=await fixture(),done=await submitWorker(f);assert.equal(await completeWorkerIntent(pool!,f.taskId,f.intent,done),true);
   const before=await getCompletionReview(pool!,f.taskId);await confirmCompletionReview(pool!,f.taskId,confirmation(before,f.goalProof));
   const h=await hypotheses.record(f.taskId,{statement:'Another controlled response may differ',context_key:'independent local context',validation_plan:'Compare controlled local response markers',acceptance_criteria:'A controlled difference is observed',rejection_criteria:'No controlled difference is observed',request_quote:goalText},{taskId:f.taskId,agentKey:'planner'});
   await pool!.query("UPDATE exploration_nodes SET state='done' WHERE id=$1",[h.assigned_intent_id]);
   await pool!.query("UPDATE exploration_nodes SET payload=jsonb_set(payload,'{follow_up,state}','\"resolved\"') WHERE id=$1",[h.fact_id]);
   assert.notEqual(await completionRevision(pool!,f.taskId),before.revision);
   assert.equal(await completeAchievedTask(pool!,f.taskId),false);
   const current=await getCompletionReview(pool!,f.taskId);assert.equal(current.pending_hypotheses.length,1);
   await assert.rejects(confirmCompletionReview(pool!,f.taskId,confirmation(current,f.goalProof)),/执行假设|hypothesis_dispositions/);
  });
  await t.test('blocked hypotheses require current revision and fresh condition evidence before suspending all-met goals',async()=>{
   const f=await fixture(),h=await record(f),execution=await receipt(f),blocker=await measured(f,'fixture prerequisite unavailable');
   await hypotheses.submit(f.taskId,{hypothesis_id:Number(h.id),revision:Number(h.revision),verdict:'blocked',summary:'The local fixture prerequisite is demonstrably unavailable',execution_ids:[execution],blocker_evidence_ids:[blocker]},ctx(f));
   const incomplete=await submitWorker(f,'blocked',[blocker]);await markWorkerIncomplete(pool!,f.taskId,f.intent,incomplete);
   const review=await getCompletionReview(pool!,f.taskId),input=confirmation(review,f.goalProof);
   const disposition={hypothesis_id:Number(h.id),revision:Number(h.revision),reason:'The controlled prerequisite is unavailable according to a current observation',evidence_ids:[blocker]};
   const unfinished=review.unfinished_intents.map(row=>({intent_id:Number(row.id),action:'abandon' as const,reason:'Preserve this blocked attempt until the measured prerequisite is supplied'}));
   await assert.rejects(confirmCompletionReview(pool!,f.taskId,{...input,dispositions:unfinished,hypothesis_dispositions:[{...disposition,revision:Number(h.revision)+1}]}),/过期/);
   await assert.rejects(confirmCompletionReview(pool!,f.taskId,{...input,dispositions:unfinished,hypothesis_dispositions:[{...disposition,evidence_ids:[f.goalProof]}]}),/observed|旧材料|当前验证/);
   const unrelated=await measured(f,'another observation does not establish this blocker');
   const latest=await getCompletionReview(pool!,f.taskId),latestInput=confirmation(latest,f.goalProof);
   await assert.rejects(confirmCompletionReview(pool!,f.taskId,{...latestInput,dispositions:unfinished,hypothesis_dispositions:[{...disposition,evidence_ids:[unrelated]}]}),/无关观察|条件证据/);
   const accepted=await confirmCompletionReview(pool!,f.taskId,{...latestInput,dispositions:unfinished,hypothesis_dispositions:[disposition]});assert.equal(accepted.outcome,'conditions_missing');
   assert.equal(await completeAchievedTask(pool!,f.taskId),false);assert.equal(await supervisor.finishCovered(f.taskId),true);
   const task=(await pool!.query('SELECT status,paused,completed_at,stopped_reason FROM tasks WHERE id=$1',[f.taskId])).rows[0];
   assert.equal(task.status,'running');assert.equal(task.paused,true);assert.equal(task.completed_at,null);assert.equal(task.stopped_reason,'conditions_missing');
   assert.equal((await pool!.query('SELECT state FROM exploration_nodes WHERE id=$1',[f.goal])).rows[0].state,'met');
   assert.equal((await pendingHypotheses(pool!,f.taskId)).length,1);
  });
  await t.test('invalidated accepted evidence remains pending for the idle heuristic even when the canonical row was resolved',async()=>{
   const f=await fixture(),h=await record(f),facts=await accept(f,h);
   await pool!.query("UPDATE exploration_nodes SET state='done' WHERE id=$1",[f.intent]);
   await pool!.query("UPDATE exploration_nodes SET assessment_state='requires_review' WHERE id=$1",[facts.proof]);
   assert.equal((await pool!.query('SELECT state FROM task_hypotheses WHERE id=$1',[h.id])).rows[0].state,'resolved');
   const sample=await new EfficiencySupervisor(pool!).sample(f.taskId);assert.equal(sample.active,0);assert.equal(sample.pendingHypotheses,1);
   const state={progress_signature:'same',plan_signature:'same',round_progress:'same',empty_rounds:5,last_progress_at:'2020-01-01',last_tick_at:'2020-01-01',active_seconds:0,base_calls:0,base_output:0,paused_reason:null};
   assert.equal(efficiencyDecision(state,sample,efficiencyOptions({idleSeconds:1,emptyRounds:1}),Date.now()),null);
  });
  await t.test('continuous completion checks the canonical frontier again and requires accepted hypotheses',async()=>{
   const f=await fixture(),h=await record(f);await pool!.query("UPDATE tasks SET execution_mode='continuous' WHERE id=$1",[f.taskId]);
   await assert.rejects(requestDiscoveryFinish(pool!,f.taskId,'All controlled local fixture directions have been observed and reviewed',[f.goalProof],[{area:'local fixture',outcome:'tested',reason:'Controlled result was retained'}]),/待执行|未解决|假设/);
   const facts=await accept(f,h),done=await submitWorker(f,'complete',[facts.proof]);assert.equal(await completeWorkerIntent(pool!,f.taskId,f.intent,done),true);
   await requestDiscoveryFinish(pool!,f.taskId,'All controlled local fixture directions have been observed and reviewed',[f.goalProof],[{area:'local fixture',outcome:'tested',reason:'Controlled result was retained'}]);
   await pool!.query('UPDATE task_hypotheses SET revision=revision+1 WHERE id=$1',[h.id]);
   assert.equal(await finishDiscoveryIfReady(pool!,f.taskId),false);
   await assert.rejects(requestDiscoveryFinish(pool!,f.taskId,'All controlled local fixture directions have been observed and reviewed',[f.goalProof],[{area:'local fixture',outcome:'tested',reason:'Controlled result was retained'}]),/假设|验收/);
   const resumed=await hypotheses.dispatch(f.taskId,{hypothesis_id:Number(h.id),revision:Number(h.revision)+1},{taskId:f.taskId,agentKey:'planner'});
   f.intent=Number(resumed.assigned_intent_id);
   await pool!.query("UPDATE exploration_nodes SET state='running',attempts=1,claimed_at=clock_timestamp() WHERE id=$1",[f.intent]);
   const renewedFacts=await accept(f,resumed),renewed=await submitWorker(f,'complete',[renewedFacts.proof]);
   assert.equal(await completeWorkerIntent(pool!,f.taskId,f.intent,renewed),true);
   await requestDiscoveryFinish(pool!,f.taskId,'All controlled local fixture directions have been observed and reviewed',[f.goalProof],[{area:'local fixture',outcome:'tested',reason:'Controlled result was retained'}]);
   assert.equal(await finishDiscoveryIfReady(pool!,f.taskId),true);
  });
 }finally{await pool?.end();try{await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);}finally{await admin.end();}}
});
