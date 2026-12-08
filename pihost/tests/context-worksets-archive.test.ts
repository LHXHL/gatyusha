import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {Pool} from 'pg';
import {runMigrations} from '../src/db/migrate.ts';
import {TaskArchives} from '../src/domains/tasks/archives.ts';
import {SessionContextIndex,ContextWorksets,type ContextScope} from '../src/domains/context/index.ts';

const exec=promisify(execFile),dsn=process.env.GATYUSHA_CONTEXT_TEST_DSN;

test('context archive restores exact text, invalidates coverage anchors and accepts old packages',{skip:!dsn},async()=>{
  assert.match(new URL(dsn!).pathname,/test/i);
  const schema='context_archive_'+process.pid+'_'+Date.now(),dir=await mkdtemp(path.join(tmpdir(),'gatyusha-context-archive-'));
  const admin=new Pool({connectionString:dsn});let pool:Pool|undefined;
  try{
    await admin.query('CREATE SCHEMA '+schema);pool=new Pool({connectionString:dsn,options:'-c search_path='+schema});await runMigrations(pool);
    await pool.query(`INSERT INTO explorations(id,goal) VALUES(1,'exact context recovery'),(2,'direct source');
      INSERT INTO tasks(id,exploration_id,name,goal,status) VALUES(1,1,'archive context','preserve exact proof','done'),(2,2,'source','source scope','done');
      INSERT INTO task_relations(task_id,source_task_id) VALUES(1,2);
      INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload) VALUES(1,1,'fact','confirmed','{"summary":"historical proof"}');`);
    const scope:ContextScope={taskId:1,role:'planner',businessId:'task-1',sessionId:'native-1',sourcePolicy:'task'};
    const index=new SessionContextIndex(pool,scope),worksets=new ContextWorksets(pool),body='Exact original proof: 中文 λ\n'+('response body\n'.repeat(3000));
    const ref=await index.store({sourceKey:'receipt-7',sourceKind:'tool_result',text:body,metadata:{tool_call_id:7}});
    await index.saveCheckpoint({stage:'independent review',next_steps:['read baseline'],unknown_actions:['earlier action has unknown outcome'],evidence_refs:[ref.ref]},
      {messageWatermark:30,messageFingerprint:'original-native-history',coveredMessages:24});
    const frame=await worksets.prepare(scope);assert.equal(await worksets.acknowledge(frame),true);
    const before=(await pool.query('SELECT * FROM task_context_review WHERE task_id=1')).rows[0];
    const archives=new TaskArchives(pool,dir),queued=await archives.queue(1);await archives.runOne();
    const saved=(await pool.query('SELECT * FROM task_archives WHERE id=$1',[queued.id])).rows[0];
    for(const table of ['context_documents','context_checkpoints','task_context_review']){
      assert.equal(saved.data_counts[table],1);assert.equal((await pool.query(`SELECT * FROM ${table} WHERE task_id=1`)).rowCount,0);
    }
    await archives.queueRestore(Number(queued.id));await archives.runOne();
    const restored=new SessionContextIndex(pool,{...scope,sessionId:'native-after-restore'});
    const read=await restored.read({ref:ref.ref,length:32000});assert.equal(read.status,'full');assert.equal(read.text,body.slice(0,32000));
    const checkpoint=await restored.checkpoint();assert.equal(checkpoint?.status,'restored');assert.equal(checkpoint?.host.coveredMessages,0);
    assert.equal(checkpoint?.requires_current_state,true);assert.deepEqual(checkpoint?.state.unknown_actions,['earlier action has unknown outcome']);
    assert.deepEqual((await pool.query('SELECT * FROM task_context_review WHERE task_id=1')).rows[0],before);
    assert.equal((await pool.query('SELECT * FROM task_completion_reviews WHERE task_id=1')).rowCount,0);

    // Source authorization is read live rather than replaced by archived permissions.
    await archives.queue(1);await archives.runOne();await pool.query('DELETE FROM task_relations WHERE task_id=1 AND source_task_id=2');
    const changed=(await pool.query('SELECT id FROM task_archives WHERE task_id=1')).rows[0];
    await archives.queueRestore(Number(changed.id));await archives.runOne();
    assert.equal((await restored.read({ref:ref.ref})).status,'stale_authorization');

    // Packages written before the context extension are still a complete source
    // restore; optional delivery/index rows are rebuilt, never assumed read.
    await archives.queue(1);await archives.runOne();
    const older=(await pool.query('SELECT * FROM task_archives WHERE task_id=1')).rows[0];
    const unpacked=path.join(dir,'old-package');await mkdir(unpacked);await exec('tar',['-xzf',older.archive_path,'-C',unpacked]);
    const manifestPath=path.join(unpacked,'manifest.json'),manifest=JSON.parse(await readFile(manifestPath,'utf8'));
    for(const table of ['context_documents','context_checkpoints','task_context_review']){await rm(path.join(unpacked,table+'.json'));delete manifest.data_counts[table];}
    await writeFile(manifestPath,JSON.stringify(manifest));await exec('tar',['-czf',older.archive_path,'-C',unpacked,'.']);
    const bytes=await readFile(older.archive_path);await pool.query('UPDATE task_archives SET sha256=$2,compressed_size=$3 WHERE id=$1',[older.id,createHash('sha256').update(bytes).digest('hex'),bytes.length]);
    await archives.queueRestore(Number(older.id));await archives.runOne();
    for(const table of ['context_documents','context_checkpoints','task_context_review'])assert.equal((await pool.query(`SELECT * FROM ${table} WHERE task_id=1`)).rowCount,0);
    assert.equal((await worksets.prepare(scope)).catalogue.total,1);assert.equal((await pool.query('SELECT archived FROM tasks WHERE id=1')).rows[0].archived,false);

    // Conversation deletion removes both text and checkpoints, including when a
    // historical task package still contains those rows.
    const conversation=Number((await pool.query("INSERT INTO conversations(agent_key) VALUES('mainagent') RETURNING id")).rows[0].id);
    const talkScope:ContextScope={...scope,conversationId:conversation,role:'mainagent',businessId:'conv-'+conversation,sourcePolicy:'owned'};
    const talk=new SessionContextIndex(pool,talkScope);await talk.store({sourceKey:'reply',sourceKind:'tool_result',text:'conversation-owned text'});
    await talk.saveCheckpoint({stage:'waiting',next_steps:['read current user request'],unknown_actions:[],evidence_refs:[]},{messageWatermark:4,messageFingerprint:'talk',coveredMessages:2});
    await archives.queue(1);await archives.runOne();await pool.query('DELETE FROM conversations WHERE id=$1',[conversation]);
    const removed=(await pool.query('SELECT id FROM task_archives WHERE task_id=1')).rows[0];await archives.queueRestore(Number(removed.id));await archives.runOne();
    assert.equal((await pool.query('SELECT * FROM context_documents WHERE conversation_id=$1',[conversation])).rowCount,0);
    assert.equal((await pool.query('SELECT * FROM context_checkpoints WHERE conversation_id=$1',[conversation])).rowCount,0);
    await assert.rejects(()=>talk.search({q:'conversation'}),/deleted or unavailable/);
  }finally{
    await pool?.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();
    assert.equal(path.dirname(path.resolve(dir)),path.resolve(tmpdir()));assert.ok(path.basename(dir).startsWith('gatyusha-context-archive-'));
    await rm(dir,{recursive:true,force:true});
  }
});
