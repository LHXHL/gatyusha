import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {PlannerContextStore,planFactReview,projectPlannerInput,type PlannerContextInput} from '../src/domains/tasks/planner-context.ts';

function input(required=false):PlannerContextInput {
  return {overview:{task:{goal:'rewritten duplicate',description:'rewritten description',original_request:{text:'original'}},
    goals:[{id:3,state:'open',text:'Keep this executable goal',resolution:{outcome:'blocked'}}],
    recent_facts:[{id:999}],user_inputs:[{source_reference:'activity:8',text:'Keep the later user instruction'}],
    related_tasks:[{source_task_id:2,recent_facts:[{id:998}],goals:[{id:4,state:'open',text:'Source goal'}]}]},
    completionReview:{required,token:'authoritative-token',goals:[{id:3,state:'open',text:'Keep this executable goal'}],
      pending_hypotheses:Array.from({length:25},(_,i)=>({id:i+1,revision:2,state:'pending',validation_plan:'Keep the actual plan '+i})),
      unfinished_intents:[{id:77}],request_sources:[{reference:'task.original_request',text:'original'},{reference:'activity:8',text:'Keep the later user instruction'}]},
    constraints:[{kind:'allow',text:'Keep the exact operating constraint'}],flow:[{id:4,revision:2}],originalRequest:{kind:'user',text:'original'}};
}

test('projection keeps executable obligations and all hypotheses while avoiding repeated original input',()=> {
  const source=input(),before=structuredClone(source),out=projectPlannerInput(source,source.originalRequest);
  assert.deepEqual(source,before,'projection must not mutate an authoritative review or caller data');
  assert.equal(out.overview.task.original_request,undefined);
  assert.equal(out.overview.task.goal,undefined);
  assert.equal(out.overview.user_inputs,undefined);
  assert.equal(out.overview.recent_facts,undefined);
  assert.equal(out.overview.related_tasks[0].recent_facts,undefined);
  assert.deepEqual(out.overview.goals,source.overview.goals);
  assert.deepEqual(out.completionReview.pending_hypotheses.map((row:any)=>row.id),source.completionReview.pending_hypotheses.map((row:any)=>row.id));
  assert.deepEqual(out.completionReview.pending_hypotheses[0].detail_ref,{tool:'list_hypotheses',arguments:{hypothesis_ids:[1]}});
  assert.deepEqual(out.constraints,source.constraints);
  assert.equal(out.completionReview.request_sources,undefined);
  assert.equal(out.request_sources[0].text_ref,'original_request.text');
  assert.equal(out.request_sources[1].text,'Keep the later user instruction');
});

test('normal-round hypotheses omit receipt bodies but preserve every identity, effective status and a full-detail route',()=> {
  const source=input(),receipts={response_body:'proof '.repeat(12000),hash:'a'.repeat(64)};
  source.completionReview.pending_hypotheses=Array.from({length:40},(_,i)=>({id:i+1,hypothesis_id:i+1,revision:4,
    state:'needs_revalidation',canonical_state:'resolved',assignment_state:'needs_revalidation',assigned_intent_id:80+i,
    intent_attempts:3,current_attempt_execution_count:1,statement:'Check this outstanding condition',context_key:'fixture',
    validation_plan:'repeat plan '.repeat(300),acceptance_criteria:'full acceptance '.repeat(200),rejection_criteria:'full rejection '.repeat(200),
    basis_evidence_ids:[5,6],result:{evidence_ids:[7,8,9],evidence_roles:{baseline_id:7,proof_id:8,control_id:9},receipts:[receipts]}}));
  const before=structuredClone(source.completionReview),out=projectPlannerInput(source,source.originalRequest),rows=out.completionReview.pending_hypotheses;
  assert.equal(rows.length,40);
  assert.deepEqual(rows.map((row:any)=>row.id),Array.from({length:40},(_,i)=>i+1));
  assert.equal(rows[0].state,'needs_revalidation');
  assert.equal(rows[0].canonical_state,'resolved');
  assert.equal(rows[0].current_attempt_execution_count,1);
  assert.deepEqual(rows[0].basis_evidence_ids,[5,6]);
  assert.deepEqual(rows[0].result_evidence_ids,[7,8,9]);
  assert.deepEqual(rows[0].detail_ref,{tool:'list_hypotheses',arguments:{hypothesis_ids:[1]}});
  assert.equal(rows[0].result,undefined);
  assert.equal(rows[0].validation_plan,undefined);
  assert.ok(JSON.stringify(rows).length<JSON.stringify(before.pending_hypotheses).length/20);
  assert.deepEqual(source.completionReview,before,'the canonical rows remain available to verification and detail tools');
});

test('own and related cold digests use explicit expandable previews without dropping any more IDs',()=> {
  const source=input(),body='complete older evidence '.repeat(500);
  source.overview.cold_digests=[{id:70,body,member_count:18}];source.overview.cold_digests_more=[71,72,73];
  source.overview.related_tasks[0].cold_digests=[{id:80,body,member_count:19}];
  source.overview.related_tasks[0].cold_digests_more=[81,82,83];
  const out=projectPlannerInput(source,source.originalRequest);
  assert.equal(out.overview.cold_digests[0].body,undefined);
  assert.equal(out.overview.cold_digests[0].truncated,true);
  assert.deepEqual(out.overview.cold_digests[0].full_ref,{tool:'expand_digest',arguments:{id:70}});
  assert.equal(out.overview.cold_digests[0].member_count,18);
  assert.deepEqual(out.overview.cold_digests_more,[71,72,73]);
  assert.deepEqual(out.overview.related_tasks[0].cold_digests_more,[81,82,83]);
  assert.equal(out.overview.related_tasks[0].cold_digests[0].truncated,true);
  assert.equal(source.overview.cold_digests[0].body,body);
  assert.ok(JSON.stringify(out.overview).length<JSON.stringify(source.overview).length/8);
});

test('required completion review remains exact, including source quotes and every pending item',()=> {
  const source=input(true),out=projectPlannerInput(source,source.originalRequest);
  assert.deepEqual(out.completionReview,source.completionReview);
  assert.equal(out.completionReview.pending_hypotheses.length,25);
  assert.notEqual(out.completionReview,source.completionReview);
});

test('fact comparison detects payload, state, relationship and deletion changes without a version increment',()=> {
  const fact={id:1,source_task_id:10,state:'confirmed',assessment_state:'active',content_version:1,payload:{summary:'Same summary',evidence:'before'}};
  const first=planFactReview([fact],[],{},0),previous={facts:first.manifest};
  assert.deepEqual(planFactReview([structuredClone(fact)],[],previous,0).changedIds,[]);
  assert.deepEqual(planFactReview([{...fact,payload:{...fact.payload,evidence:'after'}}],[],previous,0).changedIds,[1]);
  assert.deepEqual(planFactReview([{...fact,state:'dismissed'}],[],previous,0).changedIds,[1]);
  assert.deepEqual(planFactReview([fact],[{exploration_id:10,src_id:9,dst_id:1,rel:'yields'}],previous,0).changedIds,[1]);
  assert.deepEqual(planFactReview([],[],previous,0).removedIds,[1]);
});

test('the complete catalogue and rotating details include unlinked old facts and wrap fairly',()=> {
  const facts=Array.from({length:31},(_,i)=>({id:i+1,source_task_id:10,state:i===0?'dismissed':'confirmed',assessment_state:'active',content_version:1,
    payload:{summary:'Old fact '+(i+1),evidence:'retained proof '.repeat(300),conditions:'Only after the fixture prerequisite',hypothesis:'An unresolved fixture hypothesis',confidence:'inferred'}}));
  const first=planFactReview(facts,[],{},0);
  assert.equal(first.items.length,31);
  assert.deepEqual(first.rotatingIds,Array.from({length:12},(_,i)=>i+1));
  assert.equal(first.details[0].truncated,true);
  assert.deepEqual(first.details[0].full_ref,{tool:'node_detail',arguments:{id:1}});
  assert.equal(first.items[0].key_conditions.conditions.text,'Only after the fixture prerequisite');
  assert.equal(first.items[0].key_conditions.hypothesis.text,'An unresolved fixture hypothesis');
  assert.equal(first.items[0].key_conditions.confidence.text,'inferred');
  const second=planFactReview(facts,[],{facts:first.manifest},first.nextCursor);
  assert.deepEqual(second.changedIds,[]);
  assert.deepEqual(second.rotatingIds,Array.from({length:12},(_,i)=>i+13));
  const third=planFactReview(facts,[],{facts:second.manifest},second.nextCursor);
  assert.deepEqual(third.rotatingIds,[25,26,27,28,29,30,31,1,2,3,4,5]);
  assert.equal(third.items[0].state,'dismissed','dismissal is visible rather than deleting the fact from history');
});

test('a fixed cycle ceiling prevents continuous new evidence from starving historical rechecks',()=> {
  const facts=Array.from({length:31},(_,i)=>({id:i+1,source_task_id:1,state:'confirmed',content_version:1,payload:{summary:'fact '+(i+1)}}));
  let review=planFactReview(facts,[],{},0),seen=review.rotatingIds.filter(id=>id===1).length;
  for(let round=0;round<8;round++) {
    const end=facts.length;
    facts.push(...Array.from({length:20},(_,i)=>({id:end+i+1,source_task_id:1,state:'confirmed',content_version:1,payload:{summary:'new fact '+(end+i+1)}})));
    review=planFactReview(facts,[],{facts:review.manifest},review.nextCursor,review.nextCeiling);
    seen+=review.rotatingIds.filter(id=>id===1).length;
    assert.equal(review.items.length,facts.length,'new evidence still appears immediately in the full catalogue');
  }
  assert.ok(seen>=2,'an old fact must be revisited even when new facts arrive faster than the history window');
});

test('durable snapshots retain all direct sources, acknowledge only the supplied version and recover after failed rounds',async()=> {
  const base=loadConfig(),schema='planner_context_'+process.pid+'_'+Date.now();
  const admin=new Pool({connectionString:base.database.dsn});
  await admin.query('CREATE SCHEMA '+schema);
  const pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});
  try {
    await runMigrations(pool);
    await pool.query(`INSERT INTO explorations(id,description,goal) SELECT i,'fixture','fixture' FROM generate_series(1,14) i;
      INSERT INTO tasks(id,exploration_id,name,goal) SELECT i,i,'fixture','fixture' FROM generate_series(1,14) i;
      INSERT INTO task_relations(task_id,source_task_id) SELECT 1,i FROM generate_series(2,13) i;
      INSERT INTO task_relations(task_id,source_task_id) VALUES(2,14);
      INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload)
      SELECT 1,1,'fact','confirmed',jsonb_build_object('summary','owner old fact '||i,'evidence',repeat('controlled proof ',200)) FROM generate_series(1,1105) i;
      INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload)
      SELECT i,i,'fact','confirmed',jsonb_build_object('summary','source fact '||i) FROM generate_series(2,14) i;`);
    const store=new PlannerContextStore(pool),first=await store.prepare(1,input());
    assert.equal(first.catalogue.total,1117,'no recent-N or first-eight-source cap applies');
    assert.ok(first.catalogue.items.some(row=>row.summary==='owner old fact 1'));
    assert.equal(first.catalogue.items.some(row=>row.source_task_id===14),false,'transitive sources are not exposed');
    assert.equal(new Set(first.catalogue.items.map(row=>row.source_task_id)).size,13);
    const oldId=first.catalogue.items[0].id;
    await pool.query("UPDATE exploration_nodes SET payload=jsonb_set(payload,'{evidence}','\"concurrent worker update\"') WHERE id=$1",[oldId]);
    assert.equal(await store.acknowledge(first),true);
    assert.equal(await store.acknowledge(first),false,'the same or stale round cannot advance history twice');
    const next=await new PlannerContextStore(pool).prepare(1,input());
    assert.deepEqual(next.history_review.changed_ids,[oldId],'acknowledging the old snapshot cannot hide an in-flight worker update');
    assert.equal(next.history_review.rotating_ids[0],13);
    // No acknowledge models a failed/cancelled round and a process restart.
    const restarted=await new PlannerContextStore(pool).prepare(1,input());
    assert.deepEqual(restarted.history_review.rotating_ids,next.history_review.rotating_ids);
    assert.deepEqual(restarted.history_review.changed_ids,[oldId]);
    assert.equal(await store.acknowledge(next),true);
    assert.equal(await store.acknowledge(restarted),false,'concurrent prepared rounds use a revision CAS');
    const beforeEdge=await store.prepare(1,input());
    await pool.query('INSERT INTO exploration_edges(exploration_id,src_id,rel,dst_id) VALUES(1,$1,\'derived_from\',$2)',[oldId+1,oldId]);
    await store.acknowledge(beforeEdge);
    const edgeChange=await store.prepare(1,input());
    assert.deepEqual(edgeChange.history_review.changed_ids,[oldId,oldId+1]);
    await store.acknowledge(edgeChange);
    const sourceFact=first.catalogue.items.find(row=>row.source_task_id===2)!.id;
    const intent=Number((await pool.query("INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload) VALUES(1,1,'intent','done','{\"summary\":\"owner work\"}') RETURNING id")).rows[0].id);
    await pool.query("INSERT INTO exploration_edges(exploration_id,src_id,rel,dst_id) VALUES(1,$1,'derived_from',$2)",[sourceFact,intent]);
    const crossSource=await store.prepare(1,input());
    assert.deepEqual(crossSource.history_review.changed_ids,[sourceFact],'a source-fact edge stored in the owner exploration is a real inherited-fact change');
    assert.ok(crossSource.catalogue.relations.some(row=>row.src_id===sourceFact&&row.dst_id===intent&&row.source_task_id===1));
    await store.acknowledge(crossSource);
    const sameCatalogue=await store.prepare(1,input());
    assert.equal(sameCatalogue.catalogue.snapshot_id,crossSource.catalogue.snapshot_id,'delivery counters and rotating history must not invalidate an unchanged catalogue');
    assert.notEqual(sameCatalogue.snapshot.id,crossSource.snapshot.id,'delivery acknowledgement still uses its independent CAS snapshot');
    await pool.query('DELETE FROM task_relations WHERE task_id=1 AND source_task_id=13');
    const removed=await store.prepare(1,input(true));
    assert.equal(removed.catalogue.total,1116);
    assert.equal(removed.history_review.removed_ids.length,1);
    assert.equal(removed.history_review.global_recheck,true);
    assert.deepEqual(removed.completionReview,input(true).completionReview);
    assert.equal(removed.history_review.delivery_only,true);
    const modified=structuredClone(removed);modified.snapshot.nextHistoryCursor++;
    await assert.rejects(store.acknowledge(modified),/modified/);
  }finally {
    await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();
  }
});
