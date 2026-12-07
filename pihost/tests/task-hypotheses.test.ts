import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {ExplorationService} from '../src/domains/exploration/service.ts';
import {TaskHypotheses,pendingHypotheses,hasUnresolvedIntentHypotheses,assertIntentHypothesesResolved,attachIntentHypothesis,type HypothesisInput} from '../src/domains/tasks/hypotheses.ts';

const dsn=process.env.GATYUSHA_POC_TEST_DSN??loadConfig().database.dsn;
test('execution hypotheses are dispatched, executed and accepted through durable current-attempt evidence',{timeout:60000},async t=>{
 assert.match(new URL(dsn).pathname,/test/i,'requires an isolated test database');
 const schema=`hypotheses_core_${process.pid}_${Date.now()}`,admin=new Pool({connectionString:dsn});let pool:Pool|undefined;
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);pool=new Pool({connectionString:dsn,options:`-c search_path=${schema}`});await runMigrations(pool);
  const graph=new ExplorationService(pool),wakes:number[]=[],hypotheses=new TaskHypotheses(pool,id=>wakes.push(id));
  const input:HypothesisInput={statement:'A controlled local predicate may differ',context_key:'controlled fixture identity',surface:'http://fixture.invalid',validation_plan:'Compare local baseline, candidate and independent control',acceptance_criteria:'The controlled observed candidate differs and independent control rules out baseline drift',rejection_criteria:'The candidate and control establish no difference within this controlled context',request_quote:'controlled hypothesis validation'};
  async function task(){const id=Number((await pool!.query("INSERT INTO tasks(name,goal,status,original_request) VALUES('hypothesis fixture','controlled hypothesis validation','created','{\"kind\":\"user\",\"text\":\"controlled hypothesis validation\"}') RETURNING id")).rows[0].id);await graph.ensure(id);await pool!.query("UPDATE tasks SET status='running',queued=false WHERE id=$1",[id]);return id;}
  const planner=(taskId:number)=>({taskId,agentKey:'planner'}),worker=(taskId:number,intentId:number)=>({taskId,intentId,agentKey:'worker'});
  async function queued(overrides:Partial<HypothesisInput>={}){const taskId=await task(),h=await hypotheses.record(taskId,{...input,...overrides},planner(taskId));return {taskId,h,intentId:h.assigned_intent_id};}
  async function claim(taskId:number,intentId:number){await pool!.query("UPDATE exploration_nodes SET state='running',attempts=attempts+1,claimed_at=clock_timestamp() WHERE task_id=$1 AND id=$2",[taskId,intentId]);}
  async function receipt(taskId:number,intentId:number,kind='http_request',extra:Record<string,unknown>={}){
   const row=(await pool!.query(`INSERT INTO tool_calls(business_kind,business_id,tool_key,params,result,is_error,execution_ms,preflight_ms,ts,finished_at)
    VALUES('worker',$1,$2,$3::jsonb,$4::jsonb,false,0,0,clock_timestamp(),clock_timestamp()) RETURNING id`,[`task-${taskId}-intent-${intentId}`,kind,JSON.stringify({url:'http://fixture.invalid/probe'}),JSON.stringify({status:200,marker:'controlled completed fixture',...extra})])).rows[0];return Number(row.id);
  }
  let factSeq=0;
  async function fact(taskId:number,intentId:number,label='observed'){
   return graph.recordFact(taskId,{summary:`${label}-${++factSeq}`,confidence:'observed',evidence:'controlled fixture observation '+label,intent_id:intentId});
  }
  async function measurements(taskId:number,intentId:number){
   const execution_ids:number[]=[],evidence:number[]=[];
   for(const role of ['baseline','proof','control']){execution_ids.push(await receipt(taskId,intentId));evidence.push(await fact(taskId,intentId,role));}
   return {execution_ids,baseline_id:evidence[0]!,proof_id:evidence[1]!,control_id:evidence[2]!};
  }
  await t.test('registration atomically creates an inferred question and actual normal queue work, with idempotent repeats',async()=>{
   const {taskId,h,intentId}=await queued();assert.equal(h.outcome,'created');assert.equal(h.assignment_state,'queued');assert.equal(wakes.at(-1),taskId);
   const n=(await pool!.query('SELECT state,payload FROM exploration_nodes WHERE id=$1',[h.fact_id])).rows[0];assert.equal(n.payload.confidence,'inferred');assert.equal(n.payload.follow_up.intent_id,intentId);assert.equal(n.payload.follow_up.state,'dispatched');
   const owner=(await pool!.query('SELECT state,payload FROM exploration_nodes WHERE id=$1',[intentId])).rows[0];assert.equal(owner.state,'open');assert.equal(owner.payload.source_hypothesis_id,h.id);
   const again=await hypotheses.record(taskId,input,planner(taskId));assert.equal(again.outcome,'reused');assert.equal(again.id,h.id);assert.equal(again.assigned_intent_id,intentId);
   assert.equal((await pool!.query('SELECT count(*) FROM task_hypotheses WHERE task_id=$1',[taskId])).rows[0].count,'1');
   assert.equal(await hasUnresolvedIntentHypotheses(pool!,taskId,intentId),true);await assert.rejects(assertIntentHypothesesResolved(pool!,taskId,intentId),/尚未完成实际验证/);
   await pool!.query("UPDATE exploration_nodes SET payload=jsonb_set(payload,'{follow_up,state}','\"resolved\"') WHERE id=$1",[h.fact_id]);
   assert.equal((await pendingHypotheses(pool!,taskId)).length,1,'mirror edits cannot remove canonical pending work');
  });
  await t.test('a current Worker continues in its own intent without manufacturing a second Worker',async()=>{
   const taskId=await task(),intentId=await graph.addIntent(taskId,{summary:'controlled current worker'});await claim(taskId,intentId);
   const h=await hypotheses.record(taskId,input,worker(taskId,intentId));assert.equal(h.assigned_intent_id,intentId);assert.equal(h.assignment_state,'running');
   assert.equal((await pool!.query("SELECT count(*) FROM exploration_nodes WHERE task_id=$1 AND kind='intent'",[taskId])).rows[0].count,'1');
   const work=await measurements(taskId,intentId);
   assert.equal((await hypotheses.list(taskId,intentId)).items[0]!.assignment_state,'executed');
   const result=await hypotheses.submit(taskId,{hypothesis_id:h.id,revision:h.revision,verdict:'confirmed',summary:'The completed local comparison establishes this bounded predicate',...work},worker(taskId,intentId));
   assert.equal(result.accepted,true);assert.equal(result.state,'resolved');await assertIntentHypothesesResolved(pool!,taskId,intentId);
   assert.equal((await hypotheses.record(taskId,input,worker(taskId,intentId))).outcome,'reused');
   await pool!.query("UPDATE exploration_nodes SET state='done' WHERE id=$1",[intentId]);
   const accepted=(await hypotheses.list(taskId)).items[0]!;assert.equal(accepted.assignment_state,'accepted');
   assert.equal(accepted.execution_count,3);assert.equal(accepted.current_attempt_execution_count,0);
   const mirror=(await pool!.query('SELECT payload FROM exploration_nodes WHERE id=$1',[h.fact_id])).rows[0].payload;
   assert.equal(mirror.confidence,'inferred');assert.equal(mirror.follow_up.state,'resolved');assert.equal(mirror.hypothesis_result.attempt,1);
  });
  await t.test('unexecuted, bookkeeping, background, foreign and stale-attempt receipts cannot pass acceptance',async()=>{
   const {taskId,h,intentId}=await queued();await claim(taskId,intentId);const work=await measurements(taskId,intentId);
   const base={hypothesis_id:h.id,revision:1,verdict:'not_reproduced' as const,summary:'The completed local negative controls did not reproduce the hypothesis',...work};
   await assert.rejects(hypotheses.submit(taskId,base,planner(taskId)),/验证Worker/);
   const preflight=await receipt(taskId,intentId);await pool!.query('UPDATE tool_calls SET execution_ms=NULL,is_error=true WHERE id=$1',[preflight]);
   const bookkeeping=await receipt(taskId,intentId,'record_fact'),background=await receipt(taskId,intentId,'http_request',{state:'pending'});
   const foreign=await queued();await claim(foreign.taskId,foreign.intentId);const foreignReceipt=await receipt(foreign.taskId,foreign.intentId);
   for(const bad of [preflight,bookkeeping,background,foreignReceipt])await assert.rejects(hypotheses.submit(taskId,{...base,execution_ids:[bad,...work.execution_ids.slice(1)]},worker(taskId,intentId)),/执行回执/);
   await pool!.query("UPDATE tool_calls SET ts='2000-01-01' WHERE id=$1",[work.execution_ids[0]]);
   await assert.rejects(hypotheses.submit(taskId,base,worker(taskId,intentId)),/旧attempt|执行回执/);
   assert.equal((await pendingHypotheses(pool!,taskId))[0]!.state,'pending');
  });
  await t.test('current-role evidence is mandatory; raw hypotheses, old facts and reused proof roles are rejected',async()=>{
   const {taskId,h,intentId}=await queued();await claim(taskId,intentId);const old=await fact(taskId,intentId,'old-before-execution'),work=await measurements(taskId,intentId);
   const base={hypothesis_id:h.id,revision:1,verdict:'confirmed' as const,summary:'The controlled evidence confirms only this local context',...work};
   for(const proof of [h.fact_id,old])await assert.rejects(hypotheses.submit(taskId,{...base,proof_id:proof},worker(taskId,intentId)),/observed事实/);
   await assert.rejects(hypotheses.submit(taskId,{...base,control_id:work.proof_id},worker(taskId,intentId)),/三个不同/);
   await hypotheses.submit(taskId,{...base,verdict:'not_reproduced'},worker(taskId,intentId));
   await assert.rejects(hypotheses.submit(taskId,base,worker(taskId,intentId)),/已验收/);
  });
  await t.test('blocked is evidenced unfinished work; explicit re-dispatch binds a new revision and prevents late acceptance',async()=>{
   const {taskId,h,intentId}=await queued();await claim(taskId,intentId);const execution=await receipt(taskId,intentId),blocked=await fact(taskId,intentId,'prerequisite-unavailable');
   const result=await hypotheses.submit(taskId,{hypothesis_id:h.id,revision:1,verdict:'blocked',summary:'The actual local check establishes that a prerequisite is unavailable',execution_ids:[execution],blocker_evidence_ids:[blocked]},worker(taskId,intentId));
   assert.equal(result.state,'blocked');assert.equal(result.accepted,false);assert.equal((await pendingHypotheses(pool!,taskId))[0]!.assigned_attempt,1);
   await assert.rejects(hypotheses.dispatch(taskId,{hypothesis_id:h.id,revision:1,intent_id:999},planner(taskId)),/有效意图持有/);
   await pool!.query("UPDATE exploration_nodes SET state='blocked' WHERE id=$1",[intentId]);
   const requeued=await hypotheses.dispatch(taskId,{hypothesis_id:h.id,revision:1},planner(taskId));assert.equal(requeued.revision,2);assert.notEqual(requeued.assigned_intent_id,intentId);assert.equal(requeued.assignment_state,'queued');
   await assert.rejects(hypotheses.submit(taskId,{hypothesis_id:h.id,revision:1,verdict:'blocked',summary:'stale execution result must not overwrite a new owner',execution_ids:[execution],blocker_evidence_ids:[blocked]},worker(taskId,intentId)),/版本已变化|不属于当前/);
  });
  await t.test('accepted conclusions are rechecked against current facts and immutable receipt content, without invalidating unrelated later attempts',async()=>{
   const {taskId,h,intentId}=await queued();await claim(taskId,intentId);const work=await measurements(taskId,intentId);
   await hypotheses.submit(taskId,{hypothesis_id:h.id,revision:1,verdict:'confirmed',summary:'The bounded fixture is independently established',...work},worker(taskId,intentId));
   await pool!.query("UPDATE exploration_nodes SET attempts=attempts+1,claimed_at=clock_timestamp() WHERE id=$1",[intentId]);
   assert.deepEqual(await pendingHypotheses(pool!,taskId),[],'an unrelated future claim does not erase valid historical proof');
   await pool!.query("UPDATE exploration_nodes SET assessment_state='requires_review' WHERE id=$1",[work.proof_id]);
   const invalid=(await pendingHypotheses(pool!,taskId))[0]!;assert.equal(invalid.state,'needs_revalidation');assert.equal(invalid.assignment_state,'needs_revalidation');
   assert.equal((await hypotheses.record(taskId,input,planner(taskId))).state,'needs_revalidation');
   await assert.rejects(assertIntentHypothesesResolved(pool!,taskId,intentId),/尚未完成实际验证/);
   await pool!.query("UPDATE exploration_nodes SET assessment_state='active' WHERE id=$1",[work.proof_id]);
   await pool!.query("UPDATE tool_calls SET result='{\"status\":200,\"marker\":\"changed retained content\"}' WHERE id=$1",[work.execution_ids[1]]);
   assert.equal((await pendingHypotheses(pool!,taskId))[0]!.state,'needs_revalidation','changed receipt content is not the originally accepted proof');
   const requeued=await hypotheses.dispatch(taskId,{hypothesis_id:h.id,revision:1},planner(taskId));assert.equal(requeued.revision,2);assert.equal(requeued.state,'pending');assert.notEqual(requeued.assigned_intent_id,intentId);
  });
  await t.test('an actual completed execution error may establish a blocker, while preflight rejection cannot',async()=>{
   const {taskId,h,intentId}=await queued();await claim(taskId,intentId);
   const execution=await receipt(taskId,intentId,'Bash',{isError:true,content:[{type:'text',text:'controlled local prerequisite unavailable'}]});
   await pool!.query('UPDATE tool_calls SET is_error=true WHERE id=$1',[execution]);
   const evidence=await fact(taskId,intentId,'actual failed prerequisite check');
   const accepted=await hypotheses.submit(taskId,{hypothesis_id:h.id,revision:1,verdict:'blocked',summary:'Actual completed check reports the missing prerequisite',execution_ids:[execution],blocker_evidence_ids:[evidence]},worker(taskId,intentId));
   assert.equal(accepted.state,'blocked');assert.equal(accepted.accepted,false);
   await pool!.query("UPDATE exploration_nodes SET state='done' WHERE id=$1",[intentId]);
   await assert.rejects(hypotheses.record(taskId,{...input,context_key:'new context',assignment:'queued'},worker(taskId,intentId)),/有效意图|验收须/);
  });
  await t.test('registration uses real same-task sources and never restarts paused or terminal tasks',async()=>{
   const taskId=await task(),other=await task(),intentId=await graph.addIntent(other,{summary:'foreign'}),foreign=await fact(other,intentId);
   await assert.rejects(hypotheses.record(taskId,{...input,request_quote:undefined,basis_evidence_ids:[foreign]},planner(taskId)),/本任务/);
   await assert.rejects(hypotheses.record(taskId,{...input,request_quote:'invented model summary'},planner(taskId)),/真实原始请求/);
   await pool!.query('UPDATE tasks SET paused=true WHERE id=$1',[taskId]);await assert.rejects(hypotheses.record(taskId,input,planner(taskId)),/未暂停/);
   await pool!.query("UPDATE tasks SET paused=false,status='done' WHERE id=$1",[taskId]);await assert.rejects(hypotheses.record(taskId,input,planner(taskId)),/运行中/);
   assert.equal((await pool!.query('SELECT count(*) FROM task_hypotheses WHERE task_id=$1',[taskId])).rows[0].count,'0');
  });
  await t.test('non-URL surface locators fail at registration while generic non-HTTP validation can omit surface',async()=>{
   const taskId=await task();
   for(const surface of ['/relative/path','business-object:42','file:///local-fixture','http:relative'])
    await assert.rejects(hypotheses.record(taskId,{...input,surface},planner(taskId)),/surface仅接受绝对HTTP/);
   assert.equal((await pool!.query('SELECT count(*) FROM task_hypotheses WHERE task_id=$1',[taskId])).rows[0].count,'0');
   const h=await hypotheses.record(taskId,{...input,surface:undefined,context_key:'local-file-fixture'},planner(taskId));
   await claim(taskId,h.assigned_intent_id);
   const execution_ids:number[]=[],evidence:number[]=[];
   for(const role of ['baseline','proof','control']){
    const receiptId=await receipt(taskId,h.assigned_intent_id,'Bash');
    await pool!.query("UPDATE tool_calls SET params='{\"command\":\"printf controlled-local-marker\"}'::jsonb WHERE id=$1",[receiptId]);
    execution_ids.push(receiptId);evidence.push(await fact(taskId,h.assigned_intent_id,role));
   }
   const accepted=await hypotheses.submit(taskId,{hypothesis_id:h.id,revision:1,verdict:'not_reproduced',summary:'The local-file comparison did not reproduce the bounded hypothesis',execution_ids,baseline_id:evidence[0]!,proof_id:evidence[1]!,control_id:evidence[2]!},worker(taskId,h.assigned_intent_id));
   assert.equal(accepted.accepted,true);assert.equal(accepted.state,'resolved');
  });
  await t.test('existing-intent attachment belongs to its surrounding transaction and never claims dispatch after rollback',async()=>{
   const taskId=await task(),intentId=await graph.addIntent(taskId,{summary:'existing planner work'}),c=await pool!.connect();
   try{await c.query('BEGIN');const h=await attachIntentHypothesis(c,taskId,intentId,input,planner(taskId));assert.equal(h.assigned_intent_id,intentId);await c.query('ROLLBACK');}finally{c.release();}
   assert.equal((await pool!.query('SELECT count(*) FROM task_hypotheses WHERE task_id=$1',[taskId])).rows[0].count,'0');
  });
 }finally{await pool?.end();try{await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);}finally{await admin.end();}}
});
