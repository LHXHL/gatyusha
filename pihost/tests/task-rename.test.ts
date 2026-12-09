import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { Pool } from "pg";
import { runMigrations } from "../src/db/migrate.ts";
import { TaskService } from "../src/domains/tasks/service.ts";
import { routeRequest } from "../src/api/server.ts";

test("task rename PATCH persists across reads without changing execution state", {skip:!process.env.GATYUSHA_TEST_DSN}, async () => {
  const schema=`task_rename_${process.pid}_${Date.now()}`;
  const admin=new Pool({connectionString:process.env.GATYUSHA_TEST_DSN});
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool=new Pool({connectionString:process.env.GATYUSHA_TEST_DSN,options:`-c search_path=${schema}`});
  let controls=0;
  const tasks=new TaskService(pool,"/tmp/task-rename-fixture.jsonl",()=>{controls++;},()=>{controls++;});
  const server=createServer((req,res)=>void routeRequest(req,res,{pool,tasks,auth:{verifyToken:async(t:string)=>t==="fixture"}} as any));
  try {
    await runMigrations(pool);
    await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
    const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
    const patch=async(id:string,body:unknown,token=true)=>{
      const r=await fetch(`${base}/api/tasks/${id}`,{method:"PATCH",headers:{"content-type":"application/json",...(token?{authorization:"Bearer fixture"}:{})},body:JSON.stringify(body)});
      return {status:r.status,body:await r.json() as any};
    };
    const created=await tasks.create({name:"原任务",goal:"保留原目标",description:"保留原描述",queued:true});
    assert.ok(created.ok);const id=String(created.task.id);
    const original=(await pool.query("SELECT * FROM tasks WHERE id=$1",[id])).rows[0];
    assert.equal((await patch(id,{name:"未授权"},false)).status,401);
    const renamed=await patch(id,{name:"  墨云科技 YH 回归 🔍  "});
    assert.equal(renamed.status,200);assert.equal(renamed.body.id,id);assert.equal(renamed.body.name,"墨云科技 YH 回归 🔍");
    const stored=(await pool.query("SELECT * FROM tasks WHERE id=$1",[id])).rows[0];
    const execution=(row:Record<string,unknown>)=>Object.fromEntries(Object.entries(row).filter(([key])=>!['name','updated_at'].includes(key)));
    assert.deepEqual(execution(stored),execution(original));
    const detail=await fetch(`${base}/api/tasks/${id}`,{headers:{authorization:"Bearer fixture"}});
    assert.equal(detail.status,200);assert.equal((await detail.json() as any).name,renamed.body.name);
    assert.equal((await tasks.list({id:Number(id),archived:null}))[0]!.name,renamed.body.name);
    const event=(await pool.query("SELECT payload FROM business_events WHERE business_kind='task' AND business_id=$1 AND event_type='task_renamed'",[id])).rows;
    assert.equal(event.length,1);assert.deepEqual(event[0].payload,{previous_name:"原任务",name:renamed.body.name});
    assert.equal((await patch(id,{name:renamed.body.name})).status,200);
    assert.equal((await pool.query("SELECT count(*)::int n FROM business_events WHERE event_type='task_renamed' AND business_id=$1",[id])).rows[0].n,1);
    for(const body of [{},{name:null},{name:7},{name:[]},{name:" \n\t"},{name:"x".repeat(201)},{name:"bad\0name"},{name:"changed",goal:"must not modify"}])assert.equal((await patch(id,body)).status,400);
    assert.equal((await patch(id,{name:"名".repeat(200)})).status,200);
    const invalid=await fetch(`${base}/api/tasks/${id}`,{method:"PATCH",headers:{authorization:"Bearer fixture","content-type":"application/json"},body:"{"});
    assert.equal(invalid.status,400);
    for(const invalidId of ['0','9007199254740993'])assert.equal((await patch(invalidId,{name:"invalid"})).status,400);
    assert.equal((await patch('999999999',{name:"missing"})).status,404);
    for(const [status,paused,archived] of [['running',false,false],['running',true,false],['done',false,false],['timeout',false,true]] as const){
      await pool.query('UPDATE tasks SET status=$2,paused=$3,archived=$4 WHERE id=$1',[id,status,paused,archived]);
      const before=(await pool.query('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
      assert.equal((await patch(id,{name:`改名-${status}-${paused}-${archived}`})).status,200);
      const after=(await pool.query('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
      assert.deepEqual(execution(after),execution(before));
    }
    await pool.query('UPDATE tasks SET deleted_at=now() WHERE id=$1',[id]);
    assert.equal((await patch(id,{name:"已删除"})).status,404);
    assert.equal(controls,0,"metadata edits must never start, pause or resume execution");
  } finally {
    server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
    await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();
  }
});
