"use client";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { http } from "@/lib/api";
import { experienceStates, type ExperienceEntry } from "@/lib/experience";
import { SettingsPage, SettingsPanel, SettingsRow } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export default function ExperiencesPage() {
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
  const [settings, setSettings] = useState<{ enabled: boolean; retrieval_limit: number } | null>(null);
  const [query, setQuery] = useState(""),
    [state, setState] = useState(""),
    [offset, setOffset] = useState(0);
  const [items, setItems] = useState<ExperienceEntry[]>([]),
    [total, setTotal] = useState(0),
    [detail, setDetail] = useState<ExperienceEntry | null>(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    http<typeof settings>("/experiences/settings")
      .then(setSettings)
      .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      void http<{ items: ExperienceEntry[]; total: number }>(
        `/experiences?q=${encodeURIComponent(query)}&state=${state}&offset=${offset}`,
        { signal: controller.signal },
      )
        .then((value) => {
          if (!controller.signal.aborted) {
            setItems(value.items);
            setTotal(value.total);
            setError("");
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, state, offset, revision]);
  const configure = useCallback(async (value: { enabled: boolean; retrieval_limit: number }) => {
    setBusy(true);
    try {
      const result = await http<typeof value>("/experiences/settings", { method: "PUT", body: JSON.stringify(value) });
      setSettings(result);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  const toggle = async (entry: ExperienceEntry) => {
    setBusy(true);
    try {
      await http(`/experiences/${entry.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: entry.state === "disabled" }),
      });
      setRevision((v) => v + 1);
      setDetail(null);
      toast.success(entry.state === "disabled" ? tr("已启用") : tr("已停用"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsPage title={tr("经验库")}>
      <SettingsPanel>
        <SettingsRow title={tr("跨任务经验")} badge={tr("立即保存")} description={tr("复用经过验证的方法，并保留来源与使用反馈。")}>
          <Switch
            aria-label={tr("跨任务经验")}
            checked={settings?.enabled ?? false}
            disabled={!settings || busy}
            onCheckedChange={(enabled) => settings && void configure({ ...settings, enabled })}
          />
        </SettingsRow>
        <SettingsRow title={tr("单次检索上限")} badge={tr("立即保存")}>
          <select
            aria-label={tr("单次检索上限")}
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={settings?.retrieval_limit ?? 3}
            disabled={!settings || busy}
            onChange={(e) => settings && void configure({ ...settings, retrieval_limit: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} {tr("条")}</option>
            ))}
          </select>
        </SettingsRow>
      </SettingsPanel>
      <div className="flex flex-wrap items-center gap-3 py-4">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute start-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            aria-label={tr("搜索经验")}
            placeholder={tr("搜索方法或标签")}
            className="ps-9"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
          />
        </div>
        <select
          aria-label={tr("经验状态")}
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">{tr("全部状态")}</option>
          {Object.entries(experienceStates).map(([key, label]) => (
            <option value={key} key={key}>
              {tr(label)}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">{tr("{{v0}} 条", {v0: total})}</span>
      </div>
      {error && (
        <p role="alert" className="py-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-start text-sm">
          <thead className="border-b text-xs text-muted-foreground">
            <tr>
              <th className="py-3 font-normal">{tr("方法")}</th>
              <th className="px-3 font-normal">{tr("状态")}</th>
              <th className="px-3 font-normal">{tr("范围")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id} className="border-b border-border/50 hover:bg-muted/30">
                <td className="py-4">
                  <button className="text-start font-medium hover:underline" onClick={() => setDetail(e)}>
                    {e.title}
                  </button>
                  <div className="mt-1 text-xs text-muted-foreground">{e.tags.slice(0, 5).join(" · ")}</div>
                </td>
                <td className="whitespace-nowrap px-3">
                  <Badge variant="outline">{tr(experienceStates[e.state])}</Badge>
                </td>
                <td className="whitespace-nowrap px-3 text-muted-foreground">
                  {e.scope === "general" ? tr("通用方法") : tr("同一应用")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {loading ? tr("正在加载") : tr("暂无经验，已独立验证的方法将在任务结束后整理。")}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 py-4">
        <Button
          size="sm"
          variant="outline"
          disabled={offset === 0 || loading}
          onClick={() => setOffset((v) => Math.max(0, v - 30))}
        >
          {tr("上一页")}</Button>
        <Button
          size="sm"
          variant="outline"
          disabled={offset + 30 >= total || loading}
          onClick={() => setOffset((v) => v + 30)}
        >
          {tr("下一页")}</Button>
      </div>
      <Sheet
        open={!!detail}
        onOpenChange={(open) => {
          if (!open) setDetail(null);
        }}
      >
        <SheetContent className="overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{detail?.title ?? tr("经验详情")}</SheetTitle>
          </SheetHeader>
          {detail && (
            <div className="space-y-6 px-4 pb-6 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{tr(experienceStates[detail.state])}</Badge>
                <span className="text-muted-foreground">{tr("版本")}{" "}{detail.revision}</span>
                <Link href={`/function/tasks/detail/?id=${detail.source_task_id}`} className="hover:underline">
                  {tr("来源任务 #")}{detail.source_task_id}
                </Link>
                {detail.source_finding_id && (
                  <Link href={`/function/findings/detail/?id=${detail.source_finding_id}`} className="hover:underline">
                    {tr("发现 #")}{detail.source_finding_id}
                  </Link>
                )}
              </div>
              <div>
                <h3 className="mb-2 font-medium">{tr("适用前提")}</h3>
                <p className="text-muted-foreground">{detail.prerequisites}</p>
              </div>
              <div>
                <h3 className="mb-2 font-medium">{tr("验证方法")}</h3>
                <ol className="list-decimal space-y-3 ps-5 text-muted-foreground">
                  {detail.steps.map((step, index) => (
                    <li key={index}>{step}</li>
                  ))}
                </ol>
              </div>
              <div>
                <h3 className="mb-2 font-medium">{tr("成功条件")}</h3>
                <p className="text-muted-foreground">{detail.success_condition}</p>
              </div>
              <div>
                <h3 className="mb-2 font-medium">{tr("失败边界")}</h3>
                <p className="text-muted-foreground">{detail.failure_condition}</p>
              </div>
              {detail.state === "candidate" && detail.validation_note && (
                <p className="text-xs text-muted-foreground">{detail.validation_note}</p>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void toggle(detail)}>
                {detail.state === "disabled" ? tr("启用") : tr("停用")}
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </SettingsPage>
  );
}
