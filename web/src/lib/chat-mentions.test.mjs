import assert from "node:assert/strict";
import test from "node:test";
import {
  activeMention,
  mentionKinds,
  mentionSearch,
  mentionToken,
  parseMentionPage,
  selectedMentions,
} from "./chat-mentions.ts";
import { uiI18n } from "./i18n/core.ts";

test("mention trigger supports Chinese and cursor placement without hijacking email", () => {
  assert.equal(activeMention("user@example.com", 16), null);
  assert.equal(activeMention("已选 @[漏洞#1 X]", 12), null);
  assert.deepEqual(activeMention("查看@漏洞 后面的文字", 5), { start: 2, end: 5, query: "漏洞" });
  assert.equal(activeMention("@漏洞\n下一行", 8), null);
});

test("categories, Chinese aliases, IP and keyword search", () => {
  assert.equal(mentionSearch("").categories.length, 9);
  assert.equal(mentionSearch("漏").categories[0].kind, "finding");
  assert.equal(mentionSearch("漏洞").kind, "finding");
  assert.equal(mentionSearch("漏洞SQL注入").query, "SQL注入");
  assert.equal(mentionSearch("ip 192.0.2.1").kind, "ip");
  assert.equal(mentionSearch("接口 GET /api").query, "GET /api");
  assert.equal(mentionSearch("acme.com").kind, "");
});

test("tokens roundtrip labels and removing one reference preserves its neighbors", () => {
  const first = mentionToken({ kind: "finding", id: 12, label: "标题[1]\n描述" });
  const second = mentionToken({ kind: "ip", id: 13, label: "192.0.2.1" });
  const value = `分析 ${first} 和 ${second}`;
  const selected = selectedMentions(value);
  assert.equal(selected.length, 2);
  assert.equal(selected[0].label, "漏洞 #12 · 标题（1） 描述");
  const next = value.slice(0, selected[0].start) + value.slice(selected[0].start + selected[0].token.length);
  assert.equal(selectedMentions(next)[0].token, second);
});

test("JSON mention pages validate the envelope, every record, kind and cursor instead of hiding errors", () => {
  const item = { kind: "finding", id: 12, label: "fixture", description: "recorded result" };
  assert.deepEqual(parseMentionPage({ items: [] }), { items: [] });
  assert.deepEqual(parseMentionPage({ items: [item, item], next_cursor: "next" }, "finding"), {
    items: [item],
    next_cursor: "next",
  });
  for (const page of [
    null,
    [],
    {},
    { mentions: [] },
    { items: null },
    { items: {} },
    { items: [], error: "failed" },
    { items: [], next_cursor: 5 },
    { items: [], next_cursor: null },
    { items: [null] },
    { items: [{ ...item, id: 0 }] },
    { items: [{ ...item, id: "12" }] },
    { items: [{ ...item, id: Number.MAX_SAFE_INTEGER + 1 }] },
    { items: [{ ...item, label: { text: "bad" } }] },
    { items: [{ ...item, label: " " }] },
    { items: [{ ...item, description: null }] },
    { items: [{ ...item, kind: "agent" }] },
  ]) {
    assert.throws(() => parseMentionPage(page), /引用搜索响应格式异常/);
  }
  assert.throws(() => parseMentionPage({ items: [item] }, "asset"), /引用搜索响应格式异常/);
  for (const kind of ["endpoint", "ip", "app", "root_domain", "subdomain", "service"])
    assert.equal(parseMentionPage({ items: [{ ...item, kind }] }, "asset").items[0].kind, kind);
  assert.throws(
    () => parseMentionPage({ items: [{ ...item, kind: "company" }] }, "asset"),
    /引用搜索响应格式异常/,
  );
  for (const entry of mentionKinds)
    assert.equal(
      parseMentionPage({ items: [{ ...item, kind: entry.kind }] }, entry.kind).items[0].kind,
      entry.kind,
    );
});

test("stable wire tokens and existing kind aliases roundtrip when UI language changes", async () => {
  await uiI18n.changeLanguage("en");
  try {
    for (const entry of mentionKinds) {
      const token = mentionToken({ kind: entry.kind, id: 8, label: "example", description: "fixture" });
      assert.ok(token.startsWith(`@[${entry.canonicalLabel}#8 `));
      assert.equal(selectedMentions(token)[0].label, `${entry.label} #8 · example`);
      assert.equal(mentionSearch(entry.canonicalLabel + " query").kind, entry.kind);
      assert.equal(mentionSearch(entry.label + " query").kind, entry.kind);
      for (const alias of [entry.kind, entry.alias]) {
        const old = selectedMentions(`@[${alias}#8 example]`)[0];
        assert.equal(old.kind, entry.kind);
        assert.equal(old.id, 8);
        assert.equal(mentionSearch(alias + " query").kind, entry.kind);
      }
    }
    assert.equal(selectedMentions("@[unknown#8 example] @[finding#0 invalid]").length, 0);
  } finally {
    await uiI18n.changeLanguage("zh-CN");
  }
});
