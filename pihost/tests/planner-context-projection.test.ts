import assert from 'node:assert/strict';
import {test} from 'node:test';
import {projectPlannerContext,restorePlannerFrame} from '../src/pi/planner-context-projection.ts';

const content=[{type:'text',text:JSON.stringify({facts:Array.from({length:40},(_,id)=>({id,summary:'An unchanged historical observation with its original conditions and evidence reference.'}))})}];
const read=(id:string,toolName='list_facts',body=content)=>({role:'toolResult',toolCallId:id,toolName,content:body,isError:false});

test('planner request projection retains one complete read and every protocol pair without changing native history',()=>{
  const history=[{role:'user',content:'Review the complete catalogue'},
    {role:'assistant',content:[{type:'toolCall',id:'a',name:'list_facts',arguments:{}}]},read('a'),
    {role:'assistant',content:[{type:'toolCall',id:'b',name:'list_facts',arguments:{}}]},read('b')];
  const original=structuredClone(history),projected=projectPlannerContext(history);
  assert.deepEqual(history,original,'request view must not mutate transcript or receipts');
  assert.equal(projected.messages.length,history.length);
  assert.deepEqual(projected.messages[2],history[2]);
  const pointer=JSON.parse((projected.messages[4] as ReturnType<typeof read>).content[0]!.text);
  assert.equal(pointer.same_as_tool_call_id,'a');assert.equal(pointer.unchanged_duplicate,true);
  assert.equal(projected.stats.repeated_results,1);assert.ok(projected.stats.removed_characters>2000);
  assert.deepEqual(projected.messages.filter(m=>m.role==='assistant'),history.filter(m=>m.role==='assistant'));
});

test('new context, compaction and changed results cannot leave dangling references',()=>{
  const original=read('new');
  assert.deepEqual(projectPlannerContext([original]).messages,[original]);
  projectPlannerContext([read('old'),read('duplicate')]);
  assert.deepEqual(projectPlannerContext([original]).messages,[original],'no cross-request seen cache');
  const changed=read('changed','list_facts',[{type:'text',text:content[0]!.text+' changed'}]);
  const result=projectPlannerContext([original,changed]);
  assert.equal(result.stats.repeated_results,0);assert.deepEqual(result.messages,[original,changed]);
});

test('execution, writes, errors, images and short read responses remain complete',()=>{
  for(const tool of ['http_request','Bash','record_fact','submit_hypothesis_result','confirm_completion_review','finish_intent']){
    const history=[read('a',tool),read('b',tool)];assert.deepEqual(projectPlannerContext(history).messages,history);
  }
  const errors=[{...read('a'),isError:true},{...read('b'),isError:true}];
  assert.deepEqual(projectPlannerContext(errors).messages,errors);
  const images=[{...read('a'),content:[{type:'image',data:'x'.repeat(1000)}]},{...read('b'),content:[{type:'image',data:'x'.repeat(1000)}]}];
  assert.deepEqual(projectPlannerContext(images).messages,images);
  const short=[read('a','node_detail',[{type:'text',text:'small'}]),read('b','node_detail',[{type:'text',text:'small'}])];
  assert.deepEqual(projectPlannerContext(short).messages,short);
});

test('explicit force_full survives the final provider projection, including batch reads',()=>{
  for(const args of [{id:1,force_full:true},{nodes:[{id:1,force_full:true}]}]){
    const tool='nodes' in args?'read_nodes':'node_detail';
    const history=[read('a',tool),{role:'assistant',content:[{type:'toolCall',id:'b',name:tool,arguments:args}]},read('b',tool)];
    assert.deepEqual(projectPlannerContext(history).messages,history);
  }
});

test('native compaction cannot replace the complete global directory with a summary or copied marker',()=>{
  const frame='Original request: preserve the work\n完整事实目录：\n'+JSON.stringify({items:Array.from({length:286},(_,id)=>({id,summary:'historical condition '+id}))})+'\nPending hypothesis #997 remains unresolved';
  const original=[{role:'user',content:'Strategy\n'+frame+'\nMake a decision'}];
  assert.equal(restorePlannerFrame(original,frame).restored,false);
  const summary=[{role:'user',content:'Compaction summary. 完整事实目录： 286 items; previous work mostly done.'}];
  const restored=restorePlannerFrame(summary,frame);
  assert.equal(restored.restored,true);assert.equal(restored.messages.at(-1)!.content,frame);
  assert.deepEqual(summary,[{role:'user',content:'Compaction summary. 完整事实目录： 286 items; previous work mostly done.'}]);
  assert.equal(restorePlannerFrame(restored.messages,frame).restored,false);
});
