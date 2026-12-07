import assert from "node:assert/strict";
import { test } from "node:test";
import { webcrypto } from "node:crypto";
import { clientUUID } from "./uuid";

function withCrypto(value: unknown, run: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value });
  try { run(); }
  finally {
    if (original) Object.defineProperty(globalThis, "crypto", original);
    else Reflect.deleteProperty(globalThis, "crypto");
  }
}

test("native UUID keeps the Crypto receiver", () => {
  const source = { randomUUID() { assert.equal(this, source); return "native-uuid"; } };
  withCrypto(source, () => assert.equal(clientUUID(), "native-uuid"));
});

test("HTTP fallback sets v4 and variant bits and formats every byte", () => {
  const source = { getRandomValues(bytes: Uint8Array) { assert.equal(this, source); bytes.fill(255); return bytes; } };
  withCrypto(source, () => assert.equal(clientUUID(), "ffffffff-ffff-4fff-bfff-ffffffffffff"));
});

test("fallback uses fresh cryptographic bytes when randomUUID is unavailable", () => {
  withCrypto({ getRandomValues: webcrypto.getRandomValues.bind(webcrypto) }, () => {
    const values = Array.from({ length: 100 }, clientUUID);
    assert.equal(new Set(values).size, values.length);
    for (const value of values) assert.match(value, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  });
});

test("missing or failing random sources throw instead of generating a weak key", () => {
  for (const source of [undefined, {}]) withCrypto(source, () => assert.throws(clientUUID, /随机数功能不可用/));
  withCrypto({ getRandomValues() { throw new Error("random source failure"); } }, () => assert.throws(clientUUID, /random source failure/));
});
