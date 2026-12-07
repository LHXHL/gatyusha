import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PlannerReadContext} from '../src/domains/exploration/planner-reads.ts';

const result=(toolName:string,output:unknown)=>({role:'toolResult',toolName,isError:false,content:[{type:'text',text:JSON.stringify(output)}]});

test('planner conditional reads require the complete successful tool body in the final model context',()=>{
 const context=new PlannerReadContext(),reference={key:'task-1/node-42',version:'v1'},output={id:42,payload:{summary:'complete observation',evidence:'original proof'}};
 context.full('node_detail',output,[reference]);
 assert.equal(context.has(reference.key,reference.version),false,'returning a result alone does not prove delivery');
 context.sync([{role:'assistant',content:[{type:'text',text:JSON.stringify(output)}]}]);
 assert.equal(context.has(reference.key,reference.version),false,'assistant quotes cannot establish read presence');
 context.sync([{...result('node_detail',output),isError:true}]);
 assert.equal(context.has(reference.key,reference.version),false,'failed tool results are not a complete body');
 context.sync([result('another_tool',output)]);
 assert.equal(context.has(reference.key,reference.version),false,'another tool cannot impersonate a read');
 context.sync([result('node_detail',{id:42,payload:{summary:'complete observation'}})]);
 assert.equal(context.has(reference.key,reference.version),false,'a summary or truncated body is insufficient');
 context.sync([result('node_detail',output)]);
 assert.equal(context.has(reference.key,reference.version),true);
 assert.equal(context.has('task-2/node-42',reference.version),false,'presence is scoped to the authorized task');
 assert.equal(context.has(reference.key,'v2'),false,'presence is scoped to the exact content version');
});

test('context removal and compaction/reset revoke body presence, including unchanged markers',()=>{
 const context=new PlannerReadContext(),reference={key:'task-1/facts/page-1',version:'v1'},output={facts:[{id:42,summary:'full fact'}],total:1,has_more:false};
 context.full('list_facts',output,[reference]);context.sync([result('list_facts',output)]);
 assert.equal(context.has(reference.key,reference.version),true);
 context.sync([result('list_facts',{facts:[],total:1,has_more:false,unchanged:true,read_version:'v1'})]);
 assert.equal(context.has(reference.key,reference.version),false,'an unchanged marker does not replace the original body');
 context.sync([result('list_facts',output)]);context.reset();context.sync([result('list_facts',output)]);
 assert.equal(context.has(reference.key,reference.version),false,'reset starts a new delivery epoch');
 context.full('list_facts',output,[reference]);context.sync([result('list_facts',output)]);context.sync([]);
 assert.equal(context.has(reference.key,reference.version),false,'presence is rebuilt from current context, not accumulated');
});

test('batch presence is all exact delivered bodies, without treating pending parallel results as visible',()=>{
 const context=new PlannerReadContext(),a={key:'task-1/node-1',version:'v1'},b={key:'task-1/node-2',version:'v2'};
 const first={nodes:[{id:1,status:'full',node:{id:1,payload:{evidence:'A'}}},{id:2,status:'full',node:{id:2,payload:{evidence:'B'}}}]};
 context.full('read_nodes',first,[a,b]);
 assert.equal(context.has(a.key,a.version),false);
 const pending={id:3,payload:{evidence:'C'}};context.full('node_detail',pending,[{key:'task-1/node-3',version:'v3'}]);
 context.sync([result('read_nodes',first)]);
 assert.equal(context.has(a.key,a.version),true);assert.equal(context.has(b.key,b.version),true);
 assert.equal(context.has('task-1/node-3','v3'),false,'a parallel result not sent to the model is still absent');
 const projected={nodes:[first.nodes[0]]};context.sync([result('read_nodes',projected)]);
 assert.equal(context.has(a.key,a.version),false,'partially projected batch safely falls back to full reads');
 assert.equal(context.has(b.key,b.version),false);
});

test('fresh planner contexts never inherit another session delivery history',()=>{
 const first=new PlannerReadContext(),next=new PlannerReadContext(),output={id:1,payload:{evidence:'body'}},reference={key:'task-1/node-1',version:'v1'};
 first.full('node_detail',output,[reference]);first.sync([result('node_detail',output)]);next.sync([result('node_detail',output)]);
 assert.equal(first.has(reference.key,reference.version),true);assert.equal(next.has(reference.key,reference.version),false);
});
