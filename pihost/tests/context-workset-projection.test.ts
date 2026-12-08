import test from 'node:test';
import {checkProtectedMessages} from '../src/pi/context-workset.ts';
import {planFactReview} from '../src/domains/tasks/planner-context.ts';
import {relatedDocuments} from '../src/domains/context/related.ts';
import {contextMode} from '../src/domains/llm/call-policy.ts';
import assert from 'node:assert/strict';
import {checkpointHost,contextRole,projectWorksetHistory} from '../src/pi/context-workset.ts';
import {effectiveCallControls,resolveOutputLimit,withCallContext} from '../src/domains/llm/call-policy.ts';

function fixture(){const messages:any[]=[{role:'user',content:'original requirement must stay'}];for(let i=0;i<12;i++){messages.push({role:'assistant',content:[{type:'thinking',thinking:'signed private block',thinkingSignature:'signature'},{type:'toolCall',id:String(i),name:'http_request',arguments:{}}]});messages.push({role:'toolResult',toolCallId:String(i),toolName:'http_request',content:[{type:'text',text:'evidence '+i+' '+ 'x'.repeat(8000)}]});}return messages;}
function index(){const bodies=new Map<string,string>();return {bodies,async store(input:any){bodies.set(input.sourceKey,input.text);return {ref:input.sourceKey,version:'1'};}};}
test('same history comparison protects repeated corrections, exact frames and checkpoint tool receipts',async()=>{
  const native=fixture(),original=native[2];
  native.unshift(native[0]);
  const candidate=await projectWorksetHistory(native,index(),{checkpoint:{status:'current',host:checkpointHost(native.slice(0,16)),state:{evidence_refs:['tool:0']}}});
  assert.ok(candidate.messages.includes(original));
  assert.ok(checkProtectedMessages(native,candidate.messages,[]).ok);
  assert.ok(!checkProtectedMessages(native,candidate.messages.slice(1),[]).ok);
  assert.ok(!checkProtectedMessages(native,candidate.messages,['missing negative control']).ok);
});
test('changed observations revisit unchanged peers, preserve overflow and invalidate prior delivery on corrections',()=>{
  const facts=Array.from({length:70},(_,i)=>({id:i+1,payload:{context_key:i===60||i===69?'shared':String(i)}}));
  const initial=planFactReview(facts,[],{},0,0,'first');
  assert.ok(initial.review.pending.length>0);
  const next=planFactReview(facts,[],{facts:initial.manifest,review:initial.review},initial.nextCursor,initial.nextCeiling,'first');
  assert.ok(next.review.pending.length<initial.review.pending.length);
  const previous={facts:initial.manifest,review:{pending:[],delivered:initial.manifest,instructions:'first'}};
  facts[69]!.payload={...facts[69]!.payload,summary:'new observation'} as any;
  const changed=planFactReview(facts,[],previous,0,0,'first');
  assert.deepEqual(changed.changedIds,[70]);
  assert.ok(changed.coverage.priority_ids.includes(61));
  assert.ok(changed.details.some(row=>row.id===61));
  const corrected=planFactReview(facts,[],previous,0,0,'corrected');
  assert.ok(corrected.coverage.instructions_changed);
  assert.ok(corrected.review.pending.includes(60));
  assert.ok(!corrected.review.delivered['60']);
});
test('local related search follows shared vocabulary and keeps indirect matches distinct',()=>{
  const hits=relatedDocuments([{ref:'a',sample:'发票 金额 账单'},{ref:'b',sample:'账单 余额'},{ref:'c',sample:'天气'}],'发票');
  assert.deepEqual(hits.map(x=>[x.ref,x.direct_term_match]),[['a',true],['b',false]]);
});
test('per-role activation overrides the comparison default',()=>{
  const config={mode:'shadow',roles:{worker:'active'}} as const;
  assert.equal(contextMode('worker',config),'active');
  assert.equal(contextMode('reporter',config),'shadow');
});
test('checkpoint keeps pinned reads and excludes private reasoning from searchable history',async()=>{
  const messages=fixture(),store=index();
  messages[5].content[1].arguments.force_full=true;
  const checkpoint={status:'current',host:checkpointHost(messages.slice(0,17))};
  const result=await projectWorksetHistory(messages,store,{checkpoint});
  assert.ok(result.messages.includes(messages[6]));
  const stage=[...store.bodies].find(([key])=>key.startsWith('stage:'))![1];
  assert.ok(stage.includes('evidence 0'));
  assert.ok(!stage.includes('signed private block'));
  assert.ok(!stage.includes('thinkingSignature'));
});
test('old long tool results become recoverable references without modifying transcript or pairing',async()=>{const messages=fixture(),original=JSON.stringify(messages),store=index();const result=await projectWorksetHistory(messages,store);assert.equal(JSON.stringify(messages),original);assert.ok(result.stats.projectedBytes<result.stats.originalBytes/2);assert.ok(store.bodies.size>0);assert.equal(result.messages.filter(m=>m.role==='assistant').length,12);assert.equal(result.messages.filter(m=>m.role==='toolResult').length,12);assert.deepEqual(result.messages.at(-1),messages.at(-1));assert.ok(result.messages.some(m=>m.role==='assistant'&&m.content[0].thinkingSignature==='signature'));});
test('images, errors, writes and checkpoint state stay whole',async()=>{const base=fixture(),store=index();const protectedRows=[{role:'toolResult',toolName:'record_fact',content:[{type:'text',text:'x'.repeat(9000)}]},{role:'toolResult',toolName:'http_request',isError:true,content:[{type:'text',text:'x'.repeat(9000)}]},{role:'toolResult',toolName:'http_request',content:[{type:'image',data:'original'}]},{role:'toolResult',toolName:'read_context_checkpoint',content:[{type:'text',text:'x'.repeat(9000)}]}];const result=await projectWorksetHistory([...protectedRows,...base],store);assert.deepEqual(result.messages.slice(0,4),protectedRows);});
test('only an exact explicit checkpoint can archive complete older interaction groups',async()=>{const messages=fixture(),store=index(),host=checkpointHost(messages.slice(0,15));const current={status:'current',host,state:{next_steps:['unfinished'],unknown_actions:['confirm prior receipt']}};const result=await projectWorksetHistory(messages,store,{checkpoint:current});assert.ok(result.stats.checkpointMessages>0);assert.equal(result.messages[0].content,'original requirement must stay');const stale=await projectWorksetHistory(messages,index(),{checkpoint:{...current,host:{...host,messageFingerprint:'stale'}}});assert.equal(stale.stats.checkpointMessages,0);});
test('caller budgets are respected as ceilings and profile reasoning is preserved',()=>{assert.equal(resolveOutputLimit(8192,1024),1024);assert.equal(resolveOutputLimit(512,1024),512);assert.equal(resolveOutputLimit(0,0),undefined);withCallContext({role:'worker',stage:'routine',outputTokens:2048,reasoningEffort:'low'},()=>{const p=effectiveCallControls({max_tokens:8192,reasoning_effort:'high'},{maxTokens:4096});assert.equal(p.maxTokens,2048);assert.equal(p.reasoningEffort,'high');});assert.equal(contextRole({kind:'chat',agentKey:'retester'}),'retester');});
