"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { api, http } from "@/lib/api";
import type { TrafficDetail, TrafficExchange, TrafficResp } from "@/lib/types";
import { HttpCodeBlock } from "@/components/http-code-block";
import { useTaskSectionActive } from "./task-section";

export function TaskTraffic({ taskId }: { taskId: string }) {
  const active = useTaskSectionActive();
  const [data, setData] = React.useState<TrafficResp | null>(null);
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<TrafficExchange | null>(null);
  const [detail, setDetail] = React.useState<TrafficDetail | null>(null);
  const [error, setError] = React.useState("");
  const [detailError, setDetailError] = React.useState("");
  const [revision, refresh] = React.useReducer(value => value + 1, 0);
  React.useEffect(() => {
    const timer = setTimeout(() => { setFilter(query.trim()); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Revision is the explicit user refresh signal.
  React.useEffect(() => {
    if (!active) return;
    let alive = true, busy = false;
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const result = await http<TrafficResp>(`/traffic?task=${encodeURIComponent(taskId)}&page=${page}&size=25&q=${encodeURIComponent(filter)}`);
        if (alive) { setData(result); setError(""); }
      } catch (reason) { if (alive) setError((reason as Error).message); }
      finally { busy = false; }
    };
    void load();
    const timer = setInterval(() => { if (page === 0) void load(); }, 8000);
    return () => { alive = false; clearInterval(timer); };
  }, [taskId, page, filter, revision, active]);
  React.useEffect(() => {
    if (!selected) return;
    let alive = true;
    setDetail(null); setDetailError("");
    api.trafficExchange(selected.id).then(value => { if (alive) setDetail(value); }).catch(reason => { if (alive) setDetailError((reason as Error).message); });
    return () => { alive = false; };
  }, [selected]);
  const total = data?.total ?? 0;
  return <div className="task-traffic-workspace">
    <div className="task-page-inline-toolbar"><label className="task-page-search"><Search /><input aria-label="搜索当前任务流量" placeholder="搜索 URL、方法或响应内容" value={query} onChange={event => setQuery(event.target.value)} /></label><span>{total} 条请求</span><button type="button" className="task-page-icon-button" aria-label="刷新任务流量" onClick={refresh}><RefreshCw /></button></div>
    {error && <p role="status" className="task-page-notice">{error}</p>}
    {data && !data.enabled && <p className="task-page-empty">当前未开启流量采集，已保存的请求仍可查看。</p>}
    <div className="task-page-table-scroll"><table className="task-traffic-table"><thead><tr><th>方法</th><th>请求地址</th><th>状态</th><th>响应大小</th><th>时间</th></tr></thead><tbody>
      {(data?.exchanges ?? []).map(row => <tr key={row.id} data-selected={selected?.id === row.id}><td>{row.method}</td><td><button type="button" className="task-traffic-url" onClick={() => setSelected(row)} title={row.url}>{row.url}</button></td><td>{row.status || "—"}</td><td>{row.resp_len.toLocaleString()} B</td><td>{new Date(row.ts).toLocaleTimeString("zh-CN")}</td></tr>)}
    </tbody></table></div>
    {data && !data.exchanges?.length && <p className="task-page-empty">{filter ? "没有匹配的请求" : "当前任务暂无已采集请求"}</p>}
    <div className="task-page-pagination"><span>第 {page + 1} 页 · 每页 25 条</span><button type="button" aria-label="流量上一页" disabled={page === 0} onClick={() => setPage(value => value - 1)}><ChevronLeft /></button><button type="button" aria-label="流量下一页" disabled={(page + 1) * 25 >= total} onClick={() => setPage(value => value + 1)}><ChevronRight /></button></div>
    {selected && <section className="task-traffic-detail" aria-label="请求响应详情"><header><strong title={selected.url}>{selected.method} {selected.url}</strong><button type="button" onClick={() => setSelected(null)}>关闭详情</button></header>{detailError && <p role="alert">{detailError}</p>}{!detailError && detail && <div className="task-traffic-bodies"><div><h3>请求</h3><HttpCodeBlock raw={detail.req} /></div><div><h3>响应</h3><HttpCodeBlock raw={detail.resp} /></div></div>}{!detailError && !detail && <p className="task-page-empty">正在读取请求与响应…</p>}</section>}
  </div>;
}
