import assert from "node:assert/strict";
import { test } from "node:test";
import { UpdateMaintenance } from "../src/updates/maintenance.ts";
import { compareVersions } from "../src/updates/service.ts";
import { UpdateSessionLifetime } from "../src/updates/session-lifetime.ts";

function deferred<T>() {
  let resolve!: (value:T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

test("an update explicitly closes four abandoned idle sessions instead of waiting on orphan counters", async () => {
  const gate = new UpdateMaintenance();
  let closed = 0;
  for (let i = 0; i < 4; i++) {
    const lifetime = new UpdateSessionLifetime(gate, { task_id:17, worker:"planner", operation:`round-${i}` });
    lifetime.attach(() => false, async () => { closed++; });
    // The caller intentionally loses its handle without disposing it.
  }
  assert.equal(gate.diagnostics().sessions, 4);
  assert.equal(gate.diagnostics().blockers[0]?.task_id, 17);
  assert.equal(await gate.prepare("upgrade", async () => true), true);
  assert.equal(closed, 4);
  assert.deepEqual(gate.diagnostics(), { sessions:0, requests:0, blockers:[] });
});

test("active native prompts and direct side streams block updates even when isStreaming is false", async () => {
  for (const operation of ["prompt", "side_answer", "flush_events"]) {
    const gate = new UpdateMaintenance(), work = deferred<void>();
    const lifetime = new UpdateSessionLifetime(gate, { task_id:17, worker:"worker" });
    let closed = false;
    lifetime.attach(() => false, async () => { closed = true; });
    const running = lifetime.run(operation, () => work.promise);
    assert.equal(await gate.prepare("upgrade", async () => true), false);
    assert.equal(closed, false);
    assert.ok(gate.diagnostics().blockers.some(item => item.operation === operation && item.kind === "request"));
    work.resolve(); await running;
    assert.equal(await gate.prepare("upgrade", async () => true), true);
    assert.equal(closed, true);
    await assert.rejects(lifetime.run(operation, async () => {}), /会话已关闭/);
  }
});

test("initializing or streaming sessions and active database work are never discarded", async () => {
  const gate = new UpdateMaintenance();
  const lifetime = new UpdateSessionLifetime(gate, { task_id:17 });
  assert.equal(await gate.prepare("upgrade", async () => true), false);
  let streaming = true, closed = false;
  lifetime.attach(() => streaming, async () => { closed = true; });
  assert.equal(await gate.prepare("upgrade", async () => true), false);
  streaming = false;
  assert.equal(await gate.prepare("upgrade", async () => false), false);
  assert.equal(closed, false);
  assert.equal(await gate.prepare("upgrade", async () => true), true);
  assert.equal(closed, true);
});

test("simultaneous readiness requests await database checks and session close before returning ready", async () => {
  const gate = new UpdateMaintenance(), idle = deferred<boolean>(), cleanup = deferred<void>();
  const lifetime = new UpdateSessionLifetime(gate, { task_id:17 });
  lifetime.attach(() => false, () => cleanup.promise);
  let finished = false;
  const first = gate.prepare("upgrade", () => idle.promise);
  const second = gate.prepare("upgrade", async () => { throw Error("duplicate database check"); });
  void second.then(() => { finished = true; });
  await Promise.resolve(); assert.equal(finished, false);
  idle.resolve(true); await Promise.resolve();
  assert.equal(finished, false);
  assert.throws(() => gate.acquire("request"), /版本切换/);
  cleanup.resolve();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
});

test("concurrent dispose calls join the actual close; failure remains a diagnosed blocker", async () => {
  const gate = new UpdateMaintenance(), cleanup = deferred<void>();
  const lifetime = new UpdateSessionLifetime(gate, { worker:"planner" });
  lifetime.attach(() => false, () => cleanup.promise);
  const a = lifetime.dispose(), b = lifetime.dispose();
  assert.equal(a, b);
  assert.equal(gate.diagnostics().sessions, 1);
  cleanup.resolve(); await Promise.all([a,b]);
  assert.equal(gate.diagnostics().sessions, 0);
  const failed = new UpdateSessionLifetime(gate, { worker:"modeler" });
  failed.attach(() => false, async () => { throw Error("flush failed"); });
  assert.equal(await gate.prepare("upgrade", async () => true), false);
  assert.equal(gate.diagnostics().blockers[0]?.state, "cleanup_failed");
  assert.equal(gate.blocked(), false);
});

test("creation failures release their lease and cancellation cannot turn pending cleanup into readiness", async () => {
  let state = { id:"upgrade", phase:"waiting", updated_at:Date.now()/1000 };
  const gate = new UpdateMaintenance(() => state);
  new UpdateSessionLifetime(gate, {}).creationFailed();
  assert.equal(gate.diagnostics().sessions, 0);
  const cleanup = deferred<void>(), lifetime = new UpdateSessionLifetime(gate, {});
  lifetime.attach(() => false, () => cleanup.promise);
  const first = gate.prepare("upgrade", async () => true);
  await Promise.resolve(); state = { ...state, phase:"cancelled" };
  assert.equal(gate.blocked(), false);
  cleanup.resolve(); assert.equal(await first, false);
});

test("stable releases compare numerically and do not upgrade development or malformed versions", () => {
  assert.equal(compareVersions("v0.10.0", "0.2.9"), 1);
  assert.equal(compareVersions("v0.2.0", "0.2.0"), 0);
  assert.equal(compareVersions("0.2.0", "v0.2.1"), -1);
  for (const value of ["dev", "0.02.0", "1.0.0-beta", "1.0", "https://example.com", "999999999999999999999.0.0"])
    assert.equal(compareVersions(value, "0.2.0"), null);
});
test("sessions and requests finish before an atomic update admission barrier is acquired", async () => {
  const gate = new UpdateMaintenance();
  const session = gate.acquire("session"),
    request = gate.acquire("request");
  assert.equal(await gate.prepare("job", async () => true), false);
  session();
  session();
  assert.equal(await gate.prepare("job", async () => true), false);
  request();
  assert.equal(await gate.prepare("job", async () => false), false);
  let allow!: (value: boolean) => void;
  const checking = gate.prepare(
    "job",
    () =>
      new Promise((r) => {
        allow = r;
      }),
  );
  assert.throws(() => gate.acquire("session"), /版本切换/);
  assert.throws(() => gate.acquire("request"), /版本切换/);
  allow(true);
  assert.equal(await checking, true);
  assert.equal(gate.blocked(), true);
});
test("a new process stays read-only during cutover, and a cancelled or completed job releases it", async () => {
  let state = { id: "job", phase: "restarting", updated_at: Date.now() / 1000 };
  const gate = new UpdateMaintenance(() => state);
  assert.equal(gate.blocked(), true);
  state = { ...state, phase: "waiting" };
  assert.equal(gate.blocked(), false);
  assert.equal(await gate.prepare("job", async () => true), true);
  state = { ...state, phase: "cancelled" };
  assert.equal(gate.blocked(), false);
  state = { ...state, phase: "restoring" };
  assert.equal(gate.blocked(), true);
  state = { ...state, phase: "rolled_back" };
  assert.equal(gate.blocked(), false);
});
