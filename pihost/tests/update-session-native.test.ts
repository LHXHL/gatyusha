import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { loadConfig } from "../src/config.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { LlmService } from "../src/domains/llm/service.ts";
import { taskActions } from "../src/domains/tasks/action-pause.ts";
import { createHostedSession, resetPiRuntime, type HostedSession } from "../src/pi/session-host.ts";
import { updateMaintenance } from "../src/updates/maintenance.ts";
import { startMockAnthropic } from "./fixtures/mock-anthropic.ts";

test("real Pi sessions drain when idle, while a parked native prompt remains protected until disposed", {
  skip: !process.env.GATYUSHA_TEST_DSN,
}, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "update-native-"));
  const schema = "update_native_" + process.pid + "_" + Date.now();
  const admin = new Pool({ connectionString:process.env.GATYUSHA_TEST_DSN });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString:process.env.GATYUSHA_TEST_DSN, options:`-c search_path=${schema}` });
  const base = loadConfig(), config = { ...base, dataDir:directory, database:{dsn:process.env.GATYUSHA_TEST_DSN!},
    pi:{...base.pi,agentDir:path.join(directory,"agent"),modelsPath:path.join(directory,"agent/models.json")} };
  const original = process.env.GATYUSHA_UPDATE_SOCKET;
  process.env.GATYUSHA_UPDATE_SOCKET = path.join(directory,"control.sock");
  const state = async (phase:string) => writeFile(path.join(directory,"job.json"),JSON.stringify({id:"native",phase,updated_at:Date.now()/1000}));
  const sessions:HostedSession[] = [];
  const {server:mock} = await startMockAnthropic(0,{marker:"UPDATE_NATIVE_OK"});
  try {
    await mkdir(config.pi.agentDir,{recursive:true});
    await writeFile(config.pi.modelsPath,JSON.stringify({providers:{}}));
    await state("waiting");
    await runMigrations(pool);
    const profile = (await pool.query("INSERT INTO llm_profiles(name,model,format,base_url,api_key,is_default) VALUES('update-native','mock-1','anthropic',$1,'fixture',true) RETURNING id",
      [`http://127.0.0.1:${(mock.address() as {port:number}).port}`])).rows[0].id;
    await new LlmService(pool,path.join(directory,"events.jsonl"),config.pi.modelsPath).compileToPiRuntime();
    resetPiRuntime();
    const create = (businessId:string,taskId?:number) => createHostedSession(pool,config,{
      kind:"chat",businessId,taskId,provider:`profile-${profile}`,profileBinding:true,modelId:"mock-1",systemPrompt:"Local update regression fixture.",
    });
    for(let i=0;i<4;i++)sessions.push(await create("abandoned-"+i));
    await sessions[0]!.session.prompt("Reply with the fixture marker.");
    await sessions[0]!.flushEvents();
    assert.equal(updateMaintenance.diagnostics().sessions,4);
    assert.equal(await updateMaintenance.prepare("native",async()=>true),true);
    assert.equal(updateMaintenance.diagnostics().sessions,0);
    for(const h of sessions)await assert.rejects(h.session.prompt("must not execute"),/会话已关闭/);
    await state("cancelled");assert.equal(updateMaintenance.blocked(),false);
    await state("waiting");
    const h=await create("parked",17);sessions.push(h);
    taskActions(pool).hold([17]);
    const pending=h.session.prompt("must remain parked");
    const rejected=assert.rejects(pending,/session disposed/);
    assert.equal(h.session.isStreaming,false);
    assert.equal(updateMaintenance.diagnostics().requests,1);
    assert.equal(await updateMaintenance.prepare("native",async()=>true),false);
    await h.dispose();await rejected;
    assert.equal(updateMaintenance.diagnostics().requests,0);
    assert.equal(await updateMaintenance.prepare("native",async()=>true),true);
  } finally {
    await state("cancelled");updateMaintenance.blocked();
    for(const h of sessions)await h.dispose();
    taskActions(pool).release(17);
    mock.closeAllConnections();await new Promise<void>(resolve=>mock.close(()=>resolve()));
    resetPiRuntime();
    if(original===undefined)delete process.env.GATYUSHA_UPDATE_SOCKET;else process.env.GATYUSHA_UPDATE_SOCKET=original;
    await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();
    await rm(directory,{recursive:true,force:true});
  }
});
