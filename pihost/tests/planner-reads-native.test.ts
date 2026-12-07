import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {PlannerReads,PlannerReadContext} from '../src/domains/exploration/planner-reads.ts';
import {ExplorationService} from '../src/domains/exploration/service.ts';
import {registerGraphTools,GRAPH_TOOLS} from '../src/domains/exploration/tools.ts';
import {getTool,validateParams} from '../src/domains/tools/gate.ts';
import {pendingHypotheses} from '../src/domains/tasks/hypotheses.ts';

type Row=Record<string,any>;
const delivered=(name:string,output:unknown)=>({role:'toolResult',toolName:name,isError:false,content:[{type:'text',text:JSON.stringify(output)}]});
const dsn=process.env.GATYUSHA_POC_TEST_DSN??loadConfig().database.dsn;

test('planner read conditions preserve live authorization, content, relations and pagination',{skip:!dsn,timeout:60000},async t=>{
 assert.match(new URL(dsn).pathname,/test/i,'planner reads require an isolated test database');
 const schema='planner_reads_'+process.pid+'_'+Date.now(),admin=new Pool({connectionString:dsn});let pool:Pool|undefined;
 try{
  await admin.query('CREATE SCHEMA '+schema);pool=new Pool({connectionString:dsn,options:'-c search_path='+schema});await runMigrations(pool);
  await pool.query(`INSERT INTO explorations(id,description,goal) VALUES(10,'owner','goal'),(11,'source','source'),(12,'transitive','transitive'),(13,'unrelated','unrelated');
   INSERT INTO tasks(id,exploration_id,name,goal,status) VALUES(100,10,'owner','goal','running'),(101,11,'source','source','running'),(102,12,'transitive','transitive','running'),(103,13,'unrelated','unrelated','running');
   INSERT INTO task_relations(task_id,source_task_id) VALUES(100,101),(101,102);
   INSERT INTO exploration_nodes(id,task_id,exploration_id,kind,state,payload) VALUES
    (501,100,10,'fact','confirmed','{"summary":"owner one","detail":"original owner proof"}'),
    (502,101,11,'fact','confirmed','{"summary":"source two","detail":"original source proof"}'),
    (503,102,12,'fact','confirmed','{"summary":"transitive hidden"}'),
    (504,103,13,'fact','confirmed','{"summary":"unrelated hidden"}'),
    (505,101,11,'intent','running','{"summary":"source running hidden"}'),
    (506,101,11,'intent','done','{"summary":"source finished"}'),
    (507,100,10,'fact','confirmed','{"summary":"owner three","detail":"other owner proof"}');
   INSERT INTO exploration_edges(exploration_id,src_id,dst_id,rel) VALUES(11,506,502,'yields');`);
  const reads=new PlannerReads(pool),context=new PlannerReadContext();
  await t.test('batch reads retain every requested result and direct source authorization',async()=>{
   const output=await reads.nodes(100,[501,502,503,504,505,506,999].map(id=>({id})),context) as Row;
   assert.equal(output.total_requested,7);assert.deepEqual(output.nodes.map((n:Row)=>n.status),['full','full','not_found','not_found','not_found','full','not_found']);
   assert.equal(output.nodes[1].node.source_task_id,101);assert.equal(output.nodes[1].node.inherited,true);
   assert.deepEqual(output.nodes[1].relations.map((r:Row)=>[Number(r.src_id),r.rel,Number(r.dst_id)]),[[506,'yields',502]]);
   assert.ok(output.nodes.filter((n:Row)=>n.status==='full').every((n:Row)=>/^planner-read-v1:[a-f0-9]{64}$/.test(n.version)));
   const pending=await reads.nodes(100,[{id:501,known_version:output.nodes[0].version}],context) as Row;
   assert.equal(pending.nodes[0].status,'full','same reply/pending delivery cannot suppress a body');
   context.sync([delivered('read_nodes',output)]);
   const unchanged=await reads.nodes(100,[{id:501,known_version:output.nodes[0].version},{id:502,known_version:output.nodes[1].version}],context) as Row;
   assert.deepEqual(unchanged.nodes.map((n:Row)=>n.status),['unchanged','unchanged']);
   const forced=await reads.nodes(100,[{id:501,known_version:output.nodes[0].version}],context,true) as Row;
   assert.equal(forced.nodes[0].status,'full');
   const node=await reads.node(100,501,context,{known_version:output.nodes[0].version});assert.equal(node!.unchanged,true,'full batch can establish the same node body');
   const fresh=await reads.nodes(100,[{id:501,known_version:output.nodes[0].version}],new PlannerReadContext()) as Row;assert.equal(fresh.nodes[0].status,'full');
   const otherTask=await reads.nodes(101,[{id:502,known_version:output.nodes[1].version}],context) as Row;assert.equal(otherTask.nodes[0].status,'full','same source node in another authorized task has another scope');
  });
  await t.test('changes in detail, relationships and authorization invalidate equal node summaries',async()=>{
   let output=await reads.nodes(100,[{id:501}],context) as Row;context.sync([delivered('read_nodes',output)]);let version=output.nodes[0].version;
   await pool!.query("UPDATE exploration_nodes SET payload=payload||'{\"detail\":\"new proof\"}'::jsonb,content_version=content_version+1 WHERE id=501");
   output=await reads.nodes(100,[{id:501,known_version:version}],context) as Row;assert.equal(output.nodes[0].status,'full');assert.notEqual(output.nodes[0].version,version);assert.equal(output.nodes[0].node.payload.detail,'new proof');
   context.sync([delivered('read_nodes',output)]);version=output.nodes[0].version;
   await pool!.query("INSERT INTO exploration_edges(exploration_id,src_id,dst_id,rel) VALUES(10,501,507,'derived_from')");
   output=await reads.nodes(100,[{id:501,known_version:version}],context) as Row;assert.equal(output.nodes[0].status,'full');assert.notEqual(output.nodes[0].version,version);assert.equal(output.nodes[0].relations.length,1);
   context.sync([delivered('read_nodes',output)]);version=output.nodes[0].version;
   await pool!.query("DELETE FROM exploration_edges WHERE exploration_id=10 AND src_id=501 AND dst_id=507 AND rel='derived_from'");
   output=await reads.nodes(100,[{id:501,known_version:version}],context) as Row;assert.equal(output.nodes[0].status,'full');assert.notEqual(output.nodes[0].version,version);assert.equal(output.nodes[0].relations.length,0);
   context.sync([delivered('read_nodes',output)]);version=output.nodes[0].version;
   await pool!.query("INSERT INTO task_scope(task_id,kind,domain,source) VALUES(100,'root_domain','controlled.invalid','manual')");
   output=await reads.nodes(100,[{id:501,known_version:version}],context) as Row;assert.equal(output.nodes[0].status,'full');assert.notEqual(output.nodes[0].version,version,'authorization scope is part of the version');
   context.sync([delivered('read_nodes',output)]);version=output.nodes[0].version;
   await pool!.query('UPDATE tasks SET policy_revision=policy_revision+1 WHERE id=100');
   output=await reads.nodes(100,[{id:501,known_version:version}],context) as Row;assert.equal(output.nodes[0].status,'full');assert.notEqual(output.nodes[0].version,version);
   const inherited=await reads.nodes(100,[{id:502}],context) as Row;context.sync([delivered('read_nodes',inherited)]);
   await pool!.query('DELETE FROM task_relations WHERE task_id=100 AND source_task_id=101');
   const revoked=await reads.nodes(100,[{id:502,known_version:inherited.nodes[0].version}],context) as Row;assert.equal(revoked.nodes[0].status,'not_found');assert.equal(revoked.nodes[0].node,undefined,'no cached inherited body survives authorization removal');
   await pool!.query('INSERT INTO task_relations(task_id,source_task_id) VALUES(100,101)');
  });
  await t.test('fact pagination stays live and a conditional body cannot become an empty page',async()=>{
   const page=await reads.facts(100,{limit:1},context) as Row;assert.equal(page.total,3);assert.equal(page.facts.length,1);assert.equal(page.has_more,true);assert.equal(page.next_before,507);
   context.sync([delivered('list_facts',page)]);
   const unchanged=await reads.facts(100,{limit:1,known_version:page.read_version},context) as Row;
   assert.equal(unchanged.unchanged,true);assert.equal(unchanged.body_in_current_context,true);assert.equal(unchanged.total,page.total);assert.equal(unchanged.has_more,true);assert.equal(unchanged.next_before,page.next_before);
   const next=await reads.facts(100,{limit:1,before:page.next_before,known_version:page.read_version},context) as Row;assert.equal(next.unchanged,false);assert.equal(next.facts[0].id,502);
   const search=await reads.facts(100,{limit:1,q:'source',known_version:page.read_version},context) as Row;assert.equal(search.unchanged,false);assert.equal(search.total,1);assert.equal(search.facts[0].id,502);
   const forced=await reads.facts(100,{limit:1,known_version:page.read_version,force_full:true},context) as Row;assert.equal(forced.unchanged,false);assert.equal(forced.facts.length,1);
   await pool!.query("UPDATE exploration_nodes SET payload=payload||'{\"detail\":\"changed but same short summary\"}'::jsonb,content_version=content_version+1 WHERE id=507");
   const changed=await reads.facts(100,{limit:1,known_version:page.read_version},context) as Row;assert.equal(changed.unchanged,false);assert.notEqual(changed.read_version,page.read_version);
   context.reset();const reset=await reads.facts(100,{limit:1,known_version:changed.read_version},context) as Row;assert.equal(reset.unchanged,false);
  });
  await t.test('registered contracts preserve nonplanner defaults and reject executing another tool through batch reads',async()=>{
   const graph=new ExplorationService(pool!);registerGraphTools(pool!,graph,()=>{});
   assert.ok(GRAPH_TOOLS.planner.includes('read_nodes'));assert.equal(GRAPH_TOOLS.worker.includes('read_nodes'),false);
   const batch=getTool('read_nodes')!,node=getTool('node_detail')!,facts=getTool('list_facts')!;
   assert.equal(validateParams(batch,{nodes:[{id:501,known_version:'v1'}]}),null);
   assert.ok(validateParams(batch,{nodes:[]}));assert.ok(validateParams(batch,{nodes:Array.from({length:33},()=>({id:501}))}));
   const ctx={agentKey:'worker',taskId:100,businessKind:'worker',businessId:'fixture'};
   await assert.rejects(batch.execute({nodes:[{id:501}]},ctx),/仅供探索规划师/);
   const original=await node.execute({id:501,known_version:'ignored',force_full:true},ctx) as Row;assert.equal(original.read_version,undefined);assert.equal(original.relations,undefined);assert.equal(original.payload.detail,'new proof');
   const page=await facts.execute({limit:1}, {...ctx,agentKey:'mainagent'}) as Row;assert.equal(page.read_version,undefined);assert.equal(page.facts.length,1);
   assert.equal(Number((await pool!.query('SELECT count(*) AS n FROM tool_calls')).rows[0].n),0,'direct reads never create actual execution receipts');
   assert.equal(Number((await pool!.query("SELECT count(*) AS n FROM exploration_nodes WHERE kind='intent' AND task_id=100")).rows[0].n),0,'reads do not schedule or execute work');
  });
  await t.test('hypothesis detail filters are composable projections and leave the full authority intact',async()=>{
   await pool!.query(`INSERT INTO exploration_nodes(id,task_id,exploration_id,kind,state,payload) VALUES(601,100,10,'intent','blocked','{}'),(602,100,10,'intent','blocked','{}');
    INSERT INTO task_hypotheses(id,task_id,assigned_intent_id,fingerprint,statement,context_key,validation_plan,acceptance_criteria,rejection_criteria) VALUES
     (801,100,601,'one','hypothesis one','one','plan','accept','reject'),
     (802,100,602,'two','hypothesis two','two','plan','accept','reject'),
     (803,100,601,'three','hypothesis three','three','plan','accept','reject');`);
   const tool=getTool('list_hypotheses')!,ctx={agentKey:'planner',taskId:100,businessKind:'planner',businessId:'fixture'};
   const all=await tool.execute({},ctx) as Row;assert.deepEqual(all.items.map((r:Row)=>Number(r.id)),[801,802,803]);
   const selected=await tool.execute({hypothesis_ids:[801,803]},ctx) as Row;assert.deepEqual(selected.items.map((r:Row)=>Number(r.id)),[801,803]);
   const combined=await tool.execute({hypothesis_ids:[801,802],intent_id:602},ctx) as Row;assert.deepEqual(combined.items.map((r:Row)=>Number(r.id)),[802]);
   const empty=await tool.execute({hypothesis_ids:[]},ctx) as Row;assert.deepEqual(empty.items,[]);
   assert.equal((await pendingHypotheses(pool!,100)).length,3,'authority sees every pending hypothesis after any filtered read');
   assert.equal(((await tool.execute({},ctx)) as Row).items.length,3,'default legacy read remains full');
  });
 }finally{await pool?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();}
});
