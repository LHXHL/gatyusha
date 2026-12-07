import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {TaskArchives} from '../src/domains/tasks/archives.ts';
import {createHash} from 'node:crypto';

const exec=promisify(execFile);
test('planner read metadata upgrade preserves administrator descriptions, disabled tools and bindings',async()=>{
  const base=loadConfig();assert.match(new URL(base.database.dsn).pathname,/test/i);
  const schema='planner_metadata_'+process.pid+'_'+Date.now(),admin=new Pool({connectionString:base.database.dsn});
  await admin.query('CREATE SCHEMA '+schema);
  const pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});
  try{
    await runMigrations(pool);
    await pool.query("UPDATE tools SET description='Administrator-owned description',enabled=false,agents='[\"mainagent\"]'::jsonb WHERE key IN('graph_overview','node_detail','read_nodes')");
    await pool.query("DELETE FROM schema_migrations WHERE name='0130_planner_read_tools.sql'");
    await runMigrations(pool);
    const rows=(await pool.query("SELECT key,description,enabled,agents,schema FROM tools WHERE key IN('graph_overview','node_detail','read_nodes','list_facts','list_hypotheses')")).rows;
    for(const key of ['graph_overview','node_detail','read_nodes']){
      const row=rows.find(row=>row.key===key)!;
      assert.equal(row.description,'Administrator-owned description');assert.equal(row.enabled,false);assert.deepEqual(row.agents,['mainagent']);
    }
    assert.equal(rows.find(row=>row.key==='node_detail')!.schema.properties.force_full.type,'boolean');
    assert.equal(rows.find(row=>row.key==='list_facts')!.schema.properties.known_version.type,'string');
    assert.equal(rows.find(row=>row.key==='list_hypotheses')!.schema.properties.hypothesis_ids.type,'array');
  }finally{await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();}
});

test('planner delivery checkpoint survives archive restore; old packages without the checkpoint remain readable',async()=>{
  const base=loadConfig();assert.match(new URL(base.database.dsn).pathname,/test/i);
  const schema='planner_context_archive_'+process.pid+'_'+Date.now(),dir=await mkdtemp(path.join(tmpdir(),'gatyusha-planner-archive-'));
  const admin=new Pool({connectionString:base.database.dsn});await admin.query('CREATE SCHEMA '+schema);
  const pool=new Pool({connectionString:base.database.dsn,options:'-c search_path='+schema});
  try{
    await runMigrations(pool);
    const exploration=Number((await pool.query("INSERT INTO explorations(goal) VALUES('checkpoint preservation') RETURNING id")).rows[0].id);
    const task=Number((await pool.query("INSERT INTO tasks(name,goal,status,exploration_id) VALUES('archive read state','Keep the recorded observations','done',$1) RETURNING id",[exploration])).rows[0].id);
    await pool.query("INSERT INTO exploration_nodes(task_id,exploration_id,kind,state,payload) VALUES($1,$2,'fact','confirmed','{\"summary\":\"A retained historical observation\",\"confidence\":\"inferred\"}')",[task,exploration]);
    await pool.query("INSERT INTO task_planner_context(task_id,revision,manifest,history_cursor,history_ceiling) VALUES($1,7,'{\"facts\":{\"historical\":\"hash\"},\"global\":\"past snapshot\"}',3,8)",[task]);
    const before=(await pool.query('SELECT * FROM task_planner_context WHERE task_id=$1',[task])).rows[0];
    const archives=new TaskArchives(pool,dir),queued=await archives.queue(task);
    assert.equal(await archives.runOne(),true);
    const stored=(await pool.query('SELECT * FROM task_archives WHERE id=$1',[queued.id])).rows[0];
    assert.equal(stored.state,'ready');
    assert.equal((await pool.query('SELECT * FROM task_planner_context WHERE task_id=$1',[task])).rowCount,0);
    await archives.queueRestore(Number(queued.id));await archives.runOne();
    assert.deepEqual((await pool.query('SELECT * FROM task_planner_context WHERE task_id=$1',[task])).rows[0],before);
    assert.equal((await pool.query('SELECT * FROM task_completion_reviews WHERE task_id=$1',[task])).rowCount,0,'reading state must never restore a completion approval');

    await archives.queue(task);await archives.runOne();
    const older=(await pool.query('SELECT * FROM task_archives WHERE task_id=$1',[task])).rows[0];
    const unpacked=path.join(dir,'older-package');await mkdir(unpacked);
    await exec('tar',['-xzf',older.archive_path,'-C',unpacked]);
    await rm(path.join(unpacked,'task_planner_context.json'));
    const manifestPath=path.join(unpacked,'manifest.json');
    const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
    // Older versions did not export this optional checkpoint at all.
    if(manifest.data_counts)delete manifest.data_counts.task_planner_context;
    await writeFile(manifestPath,JSON.stringify(manifest));
    await exec('tar',['-czf',older.archive_path,'-C',unpacked,'.']);
    const bytes=await readFile(older.archive_path);
    await pool.query('UPDATE task_archives SET sha256=$2,compressed_size=$3 WHERE id=$1',[older.id,createHash('sha256').update(bytes).digest('hex'),bytes.length]);
    await archives.queueRestore(Number(older.id));await archives.runOne();
    assert.equal((await pool.query('SELECT archived FROM tasks WHERE id=$1',[task])).rows[0].archived,false);
    assert.equal((await pool.query('SELECT * FROM task_planner_context WHERE task_id=$1',[task])).rowCount,0,'missing optional history restarts from the full catalogue');
  }finally{
    await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();await rm(dir,{recursive:true,force:true});
  }
});
