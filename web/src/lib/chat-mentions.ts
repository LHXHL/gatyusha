import { tr } from "@/lib/i18n/core";
export const mentionKinds = [
  {
    kind: "finding",
    canonicalLabel: "漏洞",
    get label() {
      return tr("漏洞");
    },
    alias: "finding",
  },
  {
    kind: "asset",
    canonicalLabel: "资产",
    get label() {
      return tr("资产");
    },
    alias: "asset",
  },
  {
    kind: "company",
    canonicalLabel: "企业",
    get label() {
      return tr("企业");
    },
    alias: "company",
  },
  {
    kind: "endpoint",
    canonicalLabel: "接口",
    get label() {
      return tr("接口");
    },
    alias: "api",
  },
  { kind: "ip", canonicalLabel: "IP", label: "IP", alias: "ip" },
  {
    kind: "app",
    canonicalLabel: "应用",
    get label() {
      return tr("应用");
    },
    alias: "app",
  },
  {
    kind: "root_domain",
    canonicalLabel: "域名",
    get label() {
      return tr("域名");
    },
    alias: "domain",
  },
  {
    kind: "subdomain",
    canonicalLabel: "子域名",
    get label() {
      return tr("子域名");
    },
    alias: "subdomain",
  },
  {
    kind: "service",
    canonicalLabel: "服务",
    get label() {
      return tr("服务");
    },
    alias: "service",
  },
] as const;

export type MentionKind = (typeof mentionKinds)[number]["kind"];
export interface ChatMention {
  kind: MentionKind;
  id: number;
  label: string;
  description: string;
}

export interface ChatMentionPage {
  items: ChatMention[];
  next_cursor?: string;
}
const assetKinds = new Set(["asset", "endpoint", "ip", "app", "root_domain", "subdomain", "service"]);

function invalidPage(): never {
  throw new Error(tr("引用搜索响应格式异常，请重试"));
}

/** A TypeScript HTTP generic is not validation of an untrusted JSON response. */
export function parseMentionPage(value: unknown, expectedKind = ""): ChatMentionPage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalidPage();
  const page = value as Record<string, unknown>;
  if (!Array.isArray(page.items) || (page.error !== undefined && page.error !== null)) return invalidPage();
  if (page.next_cursor !== undefined && typeof page.next_cursor !== "string") return invalidPage();
  const items: ChatMention[] = [],
    seen = new Set<string>();
  for (const value of page.items) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return invalidPage();
    const item = value as Record<string, unknown>;
    if (
      !mentionKinds.some((kind) => kind.kind === item.kind) ||
      (expectedKind &&
        !(expectedKind === "asset" ? assetKinds.has(String(item.kind)) : item.kind === expectedKind)) ||
      !Number.isSafeInteger(item.id) ||
      Number(item.id) <= 0 ||
      typeof item.label !== "string" ||
      !item.label.trim() ||
      typeof item.description !== "string"
    )
      return invalidPage();
    const key = `${item.kind}:${item.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      items.push({
        kind: item.kind as MentionKind,
        id: item.id as number,
        label: item.label,
        description: item.description,
      });
    }
  }
  return { items, ...(page.next_cursor ? { next_cursor: page.next_cursor as string } : {}) };
}

function aliases(item: (typeof mentionKinds)[number]) {
  return [...new Set([item.canonicalLabel.toLowerCase(), item.label.toLowerCase(), item.kind, item.alias])];
}

export function activeMention(value: string, caret: number) {
  const before = value.slice(0, caret);
  const start = before.lastIndexOf("@");
  if (start < 0 || (start > 0 && /[\w.+/-]/.test(before[start - 1]))) return null;
  const query = before.slice(start + 1);
  if (/[[\]\r\n@]/.test(query) || query.length > 220) return null;
  return { start, end: caret, query };
}

export function mentionSearch(query: string) {
  const text = query.trimStart().toLowerCase();
  for (const item of mentionKinds) {
    for (const alias of aliases(item)) {
      if (
        text === alias ||
        text.startsWith(`${alias} `) ||
        (/[^\u0000-\u007f]/.test(alias) && text.startsWith(alias))
      ) {
        return { kind: item.kind, query: query.trimStart().slice(alias.length).trim(), categories: [] };
      }
    }
  }
  const categories = mentionKinds.filter((item) => aliases(item).some((alias) => alias.startsWith(text)));
  return { kind: "" as const, query: query.trim(), categories };
}

export function mentionToken(item: ChatMention) {
  // The wire token is locale independent; only its surrounding UI is translated.
  const kind = mentionKinds.find((entry) => entry.kind === item.kind)?.canonicalLabel;
  if (!kind || !Number.isSafeInteger(item.id) || item.id <= 0)
    throw new Error(tr("引用搜索响应格式异常，请重试"));
  const label = item.label
    .replace(/[[\]]/g, (char) => (char === "[" ? "（" : "）"))
    .replace(/\s+/g, " ")
    .slice(0, 100);
  return `@[${kind}#${item.id} ${label}]`;
}

export function selectedMentions(value: string) {
  return [...value.matchAll(/@\[([^#\]\r\n]+)#([0-9]+)(?: ([^\]\r\n]*))?\]/g)].flatMap((match) => {
    const kind = mentionKinds.find((item) => aliases(item).includes(match[1].toLowerCase()));
    const id = Number(match[2]);
    if (!kind || !Number.isSafeInteger(id) || id <= 0) return [];
    return [
      {
        token: match[0],
        kind: kind.kind,
        id,
        label: `${kind.label} #${match[2]}${match[3] ? ` · ${match[3]}` : ""}`,
        start: match.index,
      },
    ];
  });
}
