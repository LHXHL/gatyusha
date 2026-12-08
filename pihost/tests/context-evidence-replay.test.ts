import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {checkProtectedMessages,projectWorksetHistory} from '../src/pi/context-workset.ts';

test('paired replay keeps an early premise, later counterexample and correction, and recovers every omitted body',async()=>{
  const history:Record<string,any>[]=[{role:'user',content:'Compare the observations under the same identity.'}];
  const originals=new Map<string,string>(),documents=new Map<string,string>();
  for(let i=0;i<48;i++){
    if(i===30)history.push({role:'user',content:'Correction: the second identity is a separate account.'});
    const id=String(i),marker=i===2?'PREMISE_IN_MIDDLE':i===19?'COUNTEREXAMPLE_IN_MIDDLE':i===46?'RECENT_OBSERVATION':'ordinary';
    const content=[{type:'text',text:'a'.repeat(4000)+id+' '+marker+'b'.repeat(4000)}];
    originals.set(id,JSON.stringify(content));
    history.push({role:'assistant',content:[{type:'toolCall',id,name:'read_file',arguments:{}}]},
      {role:'toolResult',toolCallId:id,toolName:'read_file',content});
  }
  const store={async store(input:{text:string}){
    const version=createHash('sha256').update(input.text).digest('hex'),ref='context:'+version;
    documents.set(ref,input.text);return {ref,version};
  }};
  const baseline=JSON.stringify(history);
  const unpinned=await projectWorksetHistory(history,store);
  assert.ok(!JSON.stringify(unpinned.messages).includes('COUNTEREXAMPLE_IN_MIDDLE'),'the fixture must exercise real omission risk');
  documents.clear();
  const candidate=await projectWorksetHistory(history,store,{checkpoint:{status:'current',state:{evidence_refs:['tool:2','tool:19']}}});
  const sent=JSON.stringify(candidate.messages);
  assert.ok(checkProtectedMessages(history,candidate.messages,[]).ok);
  for(const marker of ['PREMISE_IN_MIDDLE','COUNTEREXAMPLE_IN_MIDDLE','RECENT_OBSERVATION','Correction:'])assert.ok(sent.includes(marker));
  for(const row of candidate.messages.filter(m=>m.role==='toolResult')){
    const raw=row.content[0].text;
    const actual=raw.startsWith('{')?documents.get(JSON.parse(raw).context_reference):JSON.stringify(row.content);
    assert.equal(actual,originals.get(row.toolCallId));
  }
  assert.equal(JSON.stringify(history),baseline);
  assert.equal(documents.size,42);
  assert.ok(candidate.stats.projectedBytes<candidate.stats.originalBytes);
  console.log('paired replay, message JSON bytes only',candidate.stats);
});
