import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {AgentsService} from '../src/domains/agents/service.ts';
import {ConversationsService} from '../src/domains/conversations/service.ts';
import {TaskService} from '../src/domains/tasks/service.ts';
import {TaskChatService} from '../src/domains/tasks/chat.ts';
import {resetPiRuntime} from '../src/pi/session-host.ts';
import {startMockAnthropic} from './fixtures/mock-anthropic.ts';

type WireBody=Record<string,any>;
function userTexts(body:WireBody):string[]{
  return (body.messages??[]).filter((m:any)=>m.role==='user').flatMap((m:any)=>
    typeof m.content==='string'?[m.content]:m.content.filter((b:any)=>b.type==='text').map((b:any)=>b.text));
}
function manifest(prompt:string):{references:Record<string,any>[]} {
  const body=prompt.split('【引用记录：本轮发送时读取的业务数据】\n')[1];
  assert.ok(body,'the actual model request must include the reference manifest');
  return JSON.parse(body.split('\n')[1]!);
}
async function until(check:()=>boolean|Promise<boolean>,label:string){
  const deadline=Date.now()+25000;
  while(Date.now()<deadline){if(await check())return;await new Promise(r=>setTimeout(r,20));}
  assert.fail(label);
}

test('real chat resolves current records at prompt time, preserves human messages and attachments, and isolates owned/task scopes', {timeout:120000}, async()=>{
  const base=loadConfig();assert.match(new URL(base.database.dsn).pathname,/test/i);
  const schema='chat_references_native_'+process.pid+'_'+Date.now();
  const dir=await mkdtemp(path.join(tmpdir(),'gatyusha-chat-references-native-'));
  const admin=new Pool({connectionString:base.database.dsn});
  let pool:Pool|undefined,conversations:ConversationsService|undefined,taskChat:TaskChatService|undefined;
  let releaseTools:(()=>void)|undefined,toolBarrier:Promise<void>|undefined;
  const mock=await startMockAnthropic(0,{marker:'REFERENCE_NATIVE_LOCAL_ONLY'});
  try{
    await admin.query('CREATE SCHEMA '+schema);
    pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});
    await runMigrations(pool);
    const agentDir=path.join(dir,'agent'),modelsPath=path.join(agentDir,'models.json');
    await mkdir(agentDir);await writeFile(modelsPath,'{"providers":{}}');
    const config={...base,dataDir:dir,pi:{...base.pi,agentDir,modelsPath}},dlq=path.join(dir,'dlq');
    await pool.query("INSERT INTO llm_profiles(name,format,model,base_url,api_key,is_default) VALUES('reference native local','anthropic','mock-1',$1,'fixture',TRUE)",['http://127.0.0.1:'+(mock.server.address() as {port:number}).port]);
    resetPiRuntime();
    const agents=new AgentsService(pool,dlq);
    conversations=new ConversationsService(pool,config,agents,dlq,async()=>{await toolBarrier;return [];});
    const createConversation=async()=>{
      const made=await conversations!.create('auto','reference native fixture',null);assert.ok(made.ok);
      return Number(made.conv.id);
    };
    const finding=async(name:string,evidence:string,taskId:number|null=null)=>Number((await pool!.query(
      "INSERT INTO findings(name,vulnclass,summary,detail,evidence,task_id) VALUES($1,'controlled fixture',$2,$2,$2,$3) RETURNING id",[name,evidence,taskId])).rows[0].id);
    const promptFor=(marker:string)=>{
      const prompts=mock.state.calls.flatMap(call=>userTexts(call.body??{})).filter(text=>text.startsWith(marker));
      assert.ok(prompts.length,'the real provider must receive '+marker);
      return prompts.at(-1)!;
    };
    const send=async(id:number,text:string)=>{
      assert.equal((await conversations!.send(id,text)).status,202);
      await until(()=>!conversations!.isRunning(id),'the local model turn must finish');
      return promptFor(text.split(' ')[0]!);
    };

    const id=await createConversation(),recordId=await finding('INITIAL_DATABASE_TITLE','INITIAL_DATABASE_EVIDENCE');
    const user='REF_TURN_A 请分析 @[漏洞#'+recordId+' USER_LABEL_IS_NOT_DATABASE_CONTENT]';
    toolBarrier=new Promise<void>(resolve=>releaseTools=resolve);
    assert.equal((await conversations.send(id,user,[{name:'reference.txt',path:'uploads/reference.txt',size:8}])).status,202);
    // The record changes after the turn was accepted, before its actual model
    // prompt. Selection-time labels or a stale client snapshot cannot satisfy it.
    await pool.query('UPDATE findings SET name=$2,detail=$3,summary=$3,evidence=$3,updated_at=now() WHERE id=$1',[recordId,'CURRENT_DATABASE_TITLE_A','CURRENT_DATABASE_EVIDENCE_A']);
    releaseTools!();toolBarrier=undefined;
    await until(()=>!conversations!.isRunning(id),'the reference turn must complete');
    const first=promptFor('REF_TURN_A'),firstRecord=manifest(first).references[0]!;
    assert.ok(first.startsWith(user),'the original user text stays intact');
    assert.match(first,/uploads[\\/]reference\.txt/,'attachment manifest is retained');
    assert.equal(firstRecord.status,'available');assert.equal(firstRecord.label,'CURRENT_DATABASE_TITLE_A');
    assert.equal(firstRecord.data.evidence,'CURRENT_DATABASE_EVIDENCE_A');
    assert.notEqual(firstRecord.label,'USER_LABEL_IS_NOT_DATABASE_CONTENT');
    assert.ok(!JSON.stringify(firstRecord).includes('INITIAL_DATABASE_EVIDENCE'));
    const saved=(await pool.query("SELECT detail FROM conversation_activities WHERE conversation_id=$1 AND kind='user' ORDER BY id LIMIT 1",[id])).rows[0].detail;
    assert.deepEqual(JSON.parse(saved),{text:user,attachments:[{name:'reference.txt',path:'uploads/reference.txt',size:8}]},'human activity never receives the host-only reference manifest');

    await pool.query('UPDATE findings SET name=$2,detail=$3,summary=$3,evidence=$3 WHERE id=$1',[recordId,'CURRENT_DATABASE_TITLE_B','CURRENT_DATABASE_EVIDENCE_B']);
    const second=await send(id,'REF_TURN_B @[finding#'+recordId+' still stale]');
    assert.equal(manifest(second).references[0]!.data.evidence,'CURRENT_DATABASE_EVIDENCE_B','a resumed conversation rereads the current DB record');
    const plain=await send(id,'REF_TURN_PLAIN 只回复这条普通消息');
    assert.equal(plain,'REF_TURN_PLAIN 只回复这条普通消息','a non-reference user message is not augmented');

    const duplicate=await send(id,'REF_TURN_DUPLICATE '+Array.from({length:11},()=>`@[漏洞#${recordId} repeated]`).join(' '));
    assert.equal(manifest(duplicate).references.length,1,'repeated references resolve exactly once');
    const beforeCalls=mock.state.calls.length,beforeUsers=Number((await pool.query("SELECT count(*) n FROM conversation_activities WHERE conversation_id=$1 AND kind='user'",[id])).rows[0].n);
    const excessive=await conversations.send(id,Array.from({length:11},(_,i)=>`@[漏洞#${1000+i} record]`).join(' '));
    assert.equal(excessive.status,400);assert.match(excessive.error??'',/10/);
    assert.equal(mock.state.calls.length,beforeCalls,'an over-limit turn cannot reach the provider');
    assert.equal(Number((await pool.query("SELECT count(*) n FROM conversation_activities WHERE conversation_id=$1 AND kind='user'",[id])).rows[0].n),beforeUsers,'invalid references are rejected before saving a human activity');

    const tasks=new TaskService(pool,dlq,()=>{throw new Error('fixture tasks must never launch');});
    const createTask=async()=>{const made=await tasks.create({name:'reference scope fixture',goal:'controlled records only',queued:true});assert.ok(made.ok);return Number(made.task.id);};
    const deletedTask=await createTask(),deletedFinding=await finding('DELETED_TASK_TITLE','DELETED_TASK_EVIDENCE_MUST_NOT_APPEAR',deletedTask);
    await pool.query('UPDATE tasks SET deleted_at=now() WHERE id=$1',[deletedTask]);
    const missing=await send(id,'REF_TURN_MISSING @[漏洞#999999 absent] @[漏洞#'+deletedFinding+' deleted] @[企业#999998 absent company]');
    const missingManifest=manifest(missing);
    assert.equal(missingManifest.references.length,3);
    assert.ok(missingManifest.references.every(ref=>ref.status==='unavailable'&&!Object.hasOwn(ref,'data')));
    assert.ok(!missing.includes('DELETED_TASK_EVIDENCE_MUST_NOT_APPEAR'));

    const ownedId=await createConversation();let finished='';
    assert.equal((await conversations.send(ownedId,'REF_OWNED @[漏洞#'+recordId+' raw selection]',[],{
      toolNames:[],systemPrompt:'OWNED_REFERENCE_CONTEXT_ONLY',start:async()=>true,finish:async status=>{finished=status;},
    })).status,202);
    await until(()=>!conversations!.isRunning(ownedId),'the owned local turn must finish');
    assert.equal(finished,'completed');
    const ownedCall=mock.state.calls.findLast(call=>userTexts(call.body??{}).some(text=>text.startsWith('REF_OWNED')))!;
    assert.ok(ownedCall);
    assert.ok(JSON.stringify(ownedCall.body?.system).includes('OWNED_REFERENCE_CONTEXT_ONLY'));
    const ownedBody=JSON.stringify(ownedCall.body);
    assert.ok(!ownedBody.includes('CURRENT_DATABASE_EVIDENCE_B'),'owned report/retest messages cannot acquire global records through an embedded token');
    assert.ok(!promptFor('REF_OWNED').includes('【引用记录：'),'owned source policy is preserved');

    const currentTask=await createTask(),directTask=await createTask(),unrelatedTask=await createTask();
    await pool.query('INSERT INTO task_relations(task_id,source_task_id) VALUES($1,$2)',[currentTask,directTask]);
    await pool.query("UPDATE tasks SET status='running',queued=false,paused=true WHERE id=$1",[currentTask]);
    const ownFinding=await finding('OWN_TASK_RECORD','OWN_TASK_PROOF',currentTask),directFinding=await finding('DIRECT_SOURCE_RECORD','DIRECT_SOURCE_PROOF',directTask),unrelatedFinding=await finding('UNRELATED_TASK_RECORD','UNRELATED_SECRET_PROOF',unrelatedTask);
    taskChat=new TaskChatService(pool,config,agents);taskChat.wire({isDeleting:()=>false},async()=>[]);
    const taskMessage='REF_TASK_CURRENT @[漏洞#'+ownFinding+' current] @[漏洞#'+directFinding+' direct] @[漏洞#'+unrelatedFinding+' unrelated]';
    assert.equal((await taskChat.send(currentTask,taskMessage)).status,202);
    await until(()=>!taskChat!.isBusy(currentTask),'the paused task consultation must finish');
    const taskPrompt=promptFor('REF_TASK_CURRENT'),taskManifest=manifest(taskPrompt);
    assert.deepEqual(taskManifest.references.map(ref=>[ref.id,ref.status]),[[ownFinding,'available'],[directFinding,'available'],[unrelatedFinding,'unavailable']]);
    assert.ok(taskPrompt.includes('OWN_TASK_PROOF')&&taskPrompt.includes('DIRECT_SOURCE_PROOF'));
    assert.ok(!taskPrompt.includes('UNRELATED_SECRET_PROOF'));
    const taskState=(await pool.query('SELECT status,paused FROM tasks WHERE id=$1',[currentTask])).rows[0];
    assert.deepEqual(taskState,{status:'running',paused:true},'reading a cited record does not resume the task');
  }finally{
    releaseTools?.();await taskChat?.shutdown();await conversations?.shutdown();resetPiRuntime();
    mock.server.closeAllConnections();await new Promise<void>(r=>mock.server.close(()=>r()));
    await pool?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();
    await rm(dir,{recursive:true,force:true});
  }
});
