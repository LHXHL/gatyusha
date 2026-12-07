"use client";
import { tr, getUILocale } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";


import * as React from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { api, http } from "@/lib/api";
import type { TrafficDetail, TrafficExchange, TrafficResp } from "@/lib/types";
import { HttpCodeBlock } from "@/components/http-code-block";
import { useTaskSectionActive } from "./task-section";
import { TaskRecordDetail } from "./task-record-detail";

export function TaskTraffic({ taskId }: { taskId: string }) {
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
  const active = useTaskSectionActive();
  const [data, setData] = React.useState<(TrafficResp & { taskFor: string; pageFor: number; filterFor: string }) | null>(null);
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<TrafficExchange | null>(null);
  const [detail, setDetail] = React.useState<{ id: string; value?: TrafficDetail; error?: string } | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [revision, refresh] = React.useReducer(value => value + 1, 0);
  React.useEffect(() => { setPage(0); setSelected(null); setData(null); }, [taskId]);
  React.useEffect(() => {
    const timer = setTimeout(() => { setFilter(query.trim()); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Revision is the explicit user refresh signal.
  React.useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let alive = true, busy = false;
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      setLoading(true);
      try {
        const result = await http<TrafficResp>(`/traffic?task=${encodeURIComponent(taskId)}&page=${page}&size=25&q=${encodeURIComponent(filter)}`, { signal: controller.signal });
        if (alive) { setData({ ...result, taskFor: taskId, pageFor: page, filterFor: filter }); setError(""); }
      } catch (reason) { if (alive) setError((reason as Error).message); }
      finally { busy = false; if (alive) setLoading(false); }
    };
    void load();
    const timer = setInterval(() => { if (page === 0) void load(); }, 8000);
    return () => { alive = false; controller.abort(); clearInterval(timer); };
  }, [taskId, page, filter, revision, active]);
  React.useEffect(() => {
    if (!selected || !active) return;
    let alive = true;
    setDetail({ id: selected.id });
    api.trafficExchange(selected.id).then(value => { if (alive) setDetail({ id: selected.id, value }); }).catch(reason => { if (alive) setDetail({ id: selected.id, error: (reason as Error).message }); });
    return () => { alive = false; };
  }, [selected, active]);
  const current = data?.taskFor === taskId && data?.pageFor === page && data?.filterFor === filter ? data : null;
  const currentDetail = detail?.id === selected?.id ? detail : null;
  const total = current?.total ?? 0;
  return <div className="task-record-workspace task-record-traffic">
    <div className="task-record-summary">
      <div><span>{tr("匹配请求")}</span><strong>{current ? total.toLocaleString(getUILocale()) : "—"}</strong><small>{filter ? tr("按当前搜索统计") : tr("本任务采集记录")}</small></div>
      <div><span>{tr("当前页")}</span><strong>{page + 1}</strong><small>{tr("每页 25 条")}</small></div>
      <div><span>{tr("采集状态")}</span><strong>{current ? current.enabled ? tr("开启") : tr("关闭") : "—"}</strong><small>{tr("已保存的请求可继续查看")}</small></div>
    </div>
    <div className="task-record-toolbar"><label className="task-record-search"><Search /><input aria-label={tr("搜索当前任务流量")} placeholder={tr("搜索 URL、方法或响应内容")} value={query} onChange={event => setQuery(event.target.value)} /></label><button type="button" className="task-record-refresh" aria-label={tr("刷新任务流量")} disabled={loading} onClick={refresh}><RefreshCw />{tr("刷新")}</button></div>
    {error && <p role="alert" className="task-record-notice">{error}</p>}
    {current && !current.enabled && <p className="task-record-notice">{tr("当前未开启流量采集，已保存的请求仍可查看。")}</p>}
    <div className="task-record-split">
      <section className="task-record-list" aria-label={tr("请求记录列表")}>
        <header className="task-record-list-header"><h3>{tr("请求记录")}</h3><span>{loading ? tr("正在加载") : tr("{{v0}} 条请求", {v0: total})}</span></header>
        {(current?.exchanges ?? []).map(row => <button type="button" key={row.id} className="task-record-row" aria-pressed={selected?.id === row.id} onClick={() => setSelected(row)}>
          <span className="task-record-kind">{row.method}</span><span className="task-record-row-main"><strong>{row.url}</strong><small>{row.resp_len.toLocaleString(getUILocale())} B · {row.content_type || row.host}</small></span><span className="task-record-row-side"><span className="task-record-state" data-error={row.status >= 400}>{row.status || "—"}</span><time>{new Date(row.ts).toLocaleTimeString(getUILocale())}</time></span>
        </button>)}
        {current && !current.exchanges?.length && <p className="task-record-empty">{filter ? tr("没有匹配的请求") : tr("当前任务暂无已采集请求")}</p>}
        {!current && !error && <p role="status" className="task-record-empty">{tr("正在加载")}</p>}
        <div className="task-record-pagination"><span>{tr("第 {{v0}} 页 · 每页 25 条", {v0: page + 1})}</span><button type="button" aria-label={tr("流量上一页")} disabled={page === 0 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft /></button><button type="button" aria-label={tr("流量下一页")} disabled={!current || (page + 1) * 25 >= total || loading} onClick={() => setPage(value => value + 1)}><ChevronRight /></button></div>
      </section>
      <TaskRecordDetail open={!!selected} title={tr("请求响应详情")} description={selected ? `${selected.method} ${selected.url}` : undefined} onClose={() => setSelected(null)}>
        {selected && <>
          <dl className="task-record-facts"><dt>{tr("时间")}</dt><dd>{new Date(selected.ts).toLocaleString(getUILocale())}</dd><dt>{tr("状态")}</dt><dd>{selected.status || "—"}</dd><dt>{tr("响应大小")}</dt><dd>{selected.resp_len.toLocaleString(getUILocale())} B</dd></dl>
          {currentDetail?.error && <p role="alert" className="task-record-notice">{currentDetail.error}</p>}
          {currentDetail?.value && <div className="task-record-http"><div><h4>{tr("请求")}</h4><HttpCodeBlock raw={currentDetail.value.req} /></div><div><h4>{tr("响应")}</h4><HttpCodeBlock raw={currentDetail.value.resp} /></div></div>}
          {!currentDetail?.error && !currentDetail?.value && <p className="task-record-empty">{tr("正在读取请求与响应…")}</p>}
        </>}
      </TaskRecordDetail>
    </div>
  </div>;
}
