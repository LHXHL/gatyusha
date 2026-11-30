"use client";
import * as React from "react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { SettingsDisclosure } from "@/components/settings-controls";
import { api } from "@/lib/api";
import { assetDisplayName } from "@/components/asset-review";
export function ScopeObjectPicker({
  id,
  kind,
  value,
  onChange,
}: {
  id: string;
  kind: "tasks" | "assets";
  value: string;
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [rows, setRows] = React.useState<{ id: number; name: string }[]>([]);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const labels = React.useRef(new Map<number, string>());
  const selected = value
    .split(/[,，\s]+/)
    .map(Number)
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const result =
          kind === "tasks"
            ? (await api.tasks()).tasks
                .filter((t) => t.kind !== "modeling")
                .map((t) => ({ id: Number(t.id), name: t.name || t.description || t.target_input || "任务 #" + t.id }))
                .filter((t) => !query || t.name.toLowerCase().includes(query.toLowerCase()) || String(t.id) === query)
            : (
                await api.searchAssets(
                  query
                    ? '"' + query.replaceAll('"', "") + '"'
                    : 'domain="" OR root_domain="" OR ip="" OR url="" OR app_name="" OR service_name=""',
                  "",
                  50,
                )
              ).assets.map((a) => ({ id: a.id, name: assetDisplayName(a) }));
        if (alive) {
          for (const item of result) labels.current.set(item.id, item.name);
          setRows(result);
          setError("");
        }
      } catch {
        if (alive) setError("读取失败，可使用编号填写");
      } finally {
        if (alive) setLoading(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [kind, query]);
  function toggle(n: number) {
    onChange(selected.includes(n) ? selected.filter((x) => x !== n).join(", ") : [...selected, n].join(", "));
  }
  return (
    <div className="scope-object-picker">
      <Input
        id={id}
        value={query}
        placeholder={kind === "tasks" ? "搜索任务名称或编号" : "搜索域名、IP 或 URL"}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!!selected.length && (
        <div className="scope-object-selected">
          {selected.map((n) => (
            <button type="button" key={n} onClick={() => toggle(n)} aria-label={"移除 #" + n}>
              {labels.current.get(n) || "#" + n}
              <span>×</span>
            </button>
          ))}
        </div>
      )}
      <div className="scope-object-results">
        {rows.map((row) => (
          <label key={row.id} htmlFor={id + "-option-" + row.id}>
            <Checkbox
              id={id + "-option-" + row.id}
              checked={selected.includes(row.id)}
              onCheckedChange={() => toggle(row.id)}
            />
            <span>{row.name}</span>
            <small>#{row.id}</small>
          </label>
        ))}
        {!rows.length && <p>{loading ? "正在读取…" : error || "没有匹配对象"}</p>}
      </div>
      <SettingsDisclosure title="按编号填写">
        <Input
          aria-label={kind === "tasks" ? "任务编号" : "资产编号"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="用逗号分隔"
        />
      </SettingsDisclosure>
    </div>
  );
}
