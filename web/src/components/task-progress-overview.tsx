"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRightIcon, ChartNoAxesCombinedIcon, RefreshCwIcon } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { useTaskSectionActive } from "@/components/team-workspace/task-section";
import { useTaskViewport } from "@/components/team-workspace/use-task-viewport";
import { api } from "@/lib/api";
import { getUILocale, tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";
import type { TaskProgress } from "@/lib/types";
import "./task-progress-overview.css";

type ProgressWindow = "all" | "30m";
type Bucket = TaskProgress["buckets"][number];
type PlotBucket = Bucket & { stamp: number; total_tokens: number };
type TrafficBucket = { start: string; end: string; count: number; stamp: number };
const PRIMARY = "var(--primary)";
const SECONDARY = "var(--progress-secondary)";

function count(value: number) {
  return value.toLocaleString(getUILocale());
}

function compact(value: number) {
  return new Intl.NumberFormat(getUILocale(), { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function clock(value: string | number, date = false) {
  return new Date(value).toLocaleString(getUILocale(), {
    ...(date ? { month: "short", day: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function bucketLabel(bucket: { start: string; end: string }) {
  return `${clock(bucket.start, true)} – ${clock(bucket.end, true)}`;
}

function stateLabel(key: string) {
  switch (key) {
    case "accepted":
      return tr("已验收");
    case "legacy_done":
      return tr("已完成（历史状态）");
    case "running":
      return tr("执行中");
    case "open":
      return tr("待领取");
    case "paused":
      return tr("已暂停");
    case "partial":
      return tr("部分完成");
    case "blocked":
      return tr("条件不足");
    case "budget_limited":
      return tr("预算耗尽");
    case "stopped":
      return tr("已停止");
    default:
      return tr("其它待处理");
  }
}

function milestoneLabel(kind: string) {
  switch (kind) {
    case "finding_registered":
      return tr("登记发现");
    case "intent_accepted":
      return tr("工作完成验收");
    case "intent_partial":
      return tr("工作部分完成");
    case "intent_blocked":
      return tr("工作需要补充条件");
    case "intent_budget_limited":
      return tr("工作预算耗尽");
    default:
      return tr("工作已完成");
  }
}

/** The small chart uses the same real buckets as the large chart, never an illustrative path. */
function Sparkline({ values, id, label }: { values: number[]; id: string; label: string }) {
  if (!values.length)
    return (
      <span className="progress-spark-empty" aria-hidden="true">
        —
      </span>
    );
  const max = Math.max(1, ...values);
  const x = (index: number) => (values.length === 1 ? 50 : 3 + (index / (values.length - 1)) * 94);
  const y = (value: number) => 37 - (value / max) * 31;
  const path = values.map((value, index) => `${index ? "L" : "M"}${x(index)},${y(value)}`).join(" ");
  return (
    <svg className="progress-spark" viewBox="0 0 100 42" role="img" aria-label={label}>
      <title>{label}</title>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={PRIMARY} stopOpacity="0.18" />
          <stop offset="100%" stopColor={PRIMARY} stopOpacity="0" />
        </linearGradient>
      </defs>
      {values.length > 1 && <path d={`${path} L97,42 L3,42 Z`} fill={`url(#${id})`} />}
      <path d={path} fill="none" stroke={PRIMARY} strokeWidth="2" strokeLinejoin="round" />
      {values.length === 1 && <circle cx={50} cy={y(values[0])} r="3" fill={PRIMARY} />}
    </svg>
  );
}

function ChartEmpty({ text }: { text: string }) {
  return (
    <div className="progress-chart-empty">
      <ChartNoAxesCombinedIcon aria-hidden="true" />
      <p>{text}</p>
    </div>
  );
}

/** All counters here come from task-wide server aggregation, independent of paginated record views. */
export function TaskProgressOverview({ taskId, metadata }: { taskId: string; metadata?: React.ReactNode }) {
  "use no memo";
  useUILanguage();
  const active = useTaskSectionActive();
  const viewport = useTaskViewport<HTMLElement>(active);
  const gradientId = React.useId().replace(/:/g, "");
  const [range, setRange] = React.useState<ProgressWindow>("all");
  const [snapshot, setSnapshot] = React.useState<{ taskId: string; range: ProgressWindow; data: TaskProgress } | null>(
    null,
  );
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [retry, setRetry] = React.useState(0);
  const [selectedStart, setSelectedStart] = React.useState("");
  const generation = React.useRef(0);

  React.useEffect(() => setSelectedStart(""), [taskId]);

  React.useEffect(() => {
    if (!active) return;
    const currentGeneration = ++generation.current;
    let requestVersion = 0;
    let disposed = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    setError("");
    setLoading(true);
    const load = async () => {
      if (document.hidden || disposed || inFlight) return;
      inFlight = true;
      const version = ++requestVersion;
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const data = await api.taskProgress(taskId, range, signal);
        if (!signal.aborted && !disposed && generation.current === currentGeneration && version === requestVersion) {
          setSnapshot({ taskId, range, data });
          setError("");
        }
      } catch (failure) {
        if (!signal.aborted && !disposed && generation.current === currentGeneration && version === requestVersion) {
          setError(failure instanceof Error ? failure.message : tr("任务进展加载失败"));
        }
      } finally {
        if (!disposed && generation.current === currentGeneration && version === requestVersion) {
          inFlight = false;
          setLoading(false);
        }
      }
    };
    const visibility = () => {
      if (document.hidden) {
        controller?.abort();
        ++requestVersion;
        inFlight = false;
      } else void load();
    };
    void load();
    const interval = window.setInterval(() => void load(), 15_000);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      ++generation.current;
      controller?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, taskId, range, retry]);

  const data = snapshot?.taskId === taskId && snapshot.range === range ? snapshot.data : null;
  const historyAvailable = data?.history_available !== false && data?.summary != null;
  const buckets: PlotBucket[] = historyAvailable
    ? (data?.buckets ?? []).map((bucket) => ({
        ...bucket,
        stamp: new Date(bucket.start).getTime(),
        total_tokens: bucket.input_tokens + bucket.output_tokens + bucket.cache_read_tokens + bucket.cache_write_tokens,
      }))
    : [];
  const selected = buckets.find((bucket) => bucket.start === selectedStart) ?? null;
  const traffic = data?.traffic;
  const trafficBuckets: TrafficBucket[] = (traffic?.buckets ?? []).map((bucket) => ({
    ...bucket,
    stamp: new Date(bucket.start).getTime(),
  }));
  const stateTotal = data?.states.reduce((total, state) => total + state.count, 0) ?? 0;
  const milestones = (data?.milestones ?? []).filter(
    (milestone) =>
      !selected ||
      (new Date(milestone.at).getTime() >= selected.stamp &&
        new Date(milestone.at).getTime() < new Date(selected.end).getTime()),
  );
  const summary = historyAvailable ? data?.summary : null;
  const rangeLabel = range === "all" ? tr("全程") : tr("近 30 分钟");
  const unavailableText = loading ? tr("正在加载任务进展…") : tr("任务进展尚未读取");
  const emptyText = !data
    ? unavailableText
    : historyAvailable
      ? tr("所选时段暂无模型或工具调用记录")
      : tr("历史执行明细不可用");
  const tokenEmptyText = !data
    ? unavailableText
    : historyAvailable
      ? tr("所选时段暂无模型调用记录")
      : tr("历史执行明细不可用");
  const bucketMinutes = data ? data.window.bucket_seconds / 60 : 1;
  const intervalText = tr("每 {{v0}} 分钟", { v0: count(bucketMinutes) });
  const selectBucket = (start: string) => setSelectedStart(start);
  const tick = (stamp: number) =>
    clock(stamp, !!data && new Date(data.window.end).getTime() - new Date(data.window.start).getTime() > 86_400_000);
  const tooltipStyle = {
    background: "var(--popover)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    fontSize: 11,
    color: "var(--popover-foreground)",
  };
  const labelTooltip = (stamp: unknown) => {
    const bucket =
      buckets.find((entry) => entry.stamp === Number(stamp)) ??
      trafficBuckets.find((entry) => entry.stamp === Number(stamp));
    return bucket ? bucketLabel(bucket) : clock(Number(stamp), true);
  };
  const windowAction = (key: ProgressWindow) => {
    setSelectedStart("");
    setRange(key);
  };

  return (
    <section ref={viewport.ref} className="task-progress-overview" aria-label={tr("任务进展")} aria-busy={loading && !data}>
      <div className="progress-topline">
        {metadata}
        <div className="progress-controls">
          <fieldset className="progress-range" aria-label={tr("趋势时间范围")}>
            <button type="button" aria-pressed={range === "all"} onClick={() => windowAction("all")}>
              {tr("全程")}
            </button>
            <button type="button" aria-pressed={range === "30m"} onClick={() => windowAction("30m")}>
              {tr("近 30 分钟")}
            </button>
          </fieldset>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("刷新任务进展")}
            onClick={() => setRetry((value) => value + 1)}
            disabled={loading}
          >
            <RefreshCwIcon className={loading ? "progress-refreshing" : ""} />
          </Button>
        </div>
      </div>

      {error && (
        <div className="progress-error" role="alert">
          <span>
            {tr("任务进展加载失败")}
            {data ? tr("，下方保留上次读取的记录。") : ""} <span className="progress-error-detail">{error}</span>
          </span>
          <Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>
            {tr("重试")}
          </Button>
        </div>
      )}
      {data?.history_available === false && (
        <p className="progress-history-note">
          {tr("任务归档后历史调用明细可能已清理；当前工作分布仍按现存工作项显示。")}
        </p>
      )}

      <div className="progress-stats">
        {(
          [
            ["model_calls", tr("模型调用")],
            ["tool_calls", tr("工具调用")],
            ["registered_findings", tr("登记发现")],
          ] as const
        ).map(([key, label]) => (
          <div className="progress-stat" key={key}>
            <div>
              <span>{label}</span>
              <strong>
                <bdi dir="ltr">{summary ? count(summary[key]) : "—"}</bdi>
                <small>{key === "registered_findings" ? tr("项") : tr("次")}</small>
              </strong>
              <p>
                {key === "registered_findings"
                  ? tr("登记数量，非独立验证结论")
                  : tr("{{v0}}内的实际记录", { v0: rangeLabel })}
              </p>
            </div>
            <Sparkline
              values={buckets.map((bucket) => bucket[key])}
              id={`${gradientId}-${key}`}
              label={tr("{{v0}}时段走势", { v0: label })}
            />
          </div>
        ))}
      </div>

      <div className="progress-main-grid">
        <section className="progress-panel progress-activity" aria-label={tr("执行活跃度")}>
          <div className="progress-panel-heading">
            <h3>{tr("执行活跃度")}</h3>
            <span>
              {intervalText} · {tr("次")}
            </span>
          </div>
          <div className="progress-legend">
            <span>
              <i />
              {tr("模型调用")}
            </span>
            <span>
              <i className="progress-legend-secondary" />
              {tr("工具调用")}
            </span>
          </div>
          {buckets.length && summary && summary.model_calls + summary.tool_calls > 0 ? (
            <div className="progress-chart progress-main-chart" dir="ltr">
              {viewport.ready && <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <AreaChart
                  data={buckets}
                  margin={{ top: 10, right: 10, bottom: 6, left: 0 }}
                  onClick={(state) => {
                    const index = Number(state.activeTooltipIndex);
                    if (Number.isInteger(index) && buckets[index]) selectBucket(buckets[index].start);
                  }}
                  accessibilityLayer
                >
                  <defs>
                    <linearGradient id={`${gradientId}-activity`} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={PRIMARY} stopOpacity={0.21} />
                      <stop offset="100%" stopColor={PRIMARY} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="stamp"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={tick}
                    minTickGap={35}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    width={40}
                    tickFormatter={compact}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={labelTooltip}
                    formatter={(value, name) => [count(Number(value)), name]}
                  />
                  <Area
                    dataKey="model_calls"
                    name={tr("模型调用")}
                    type="linear"
                    stroke={PRIMARY}
                    strokeWidth={2}
                    fill={`url(#${gradientId}-activity)`}
                    isAnimationActive={false}
                    dot={buckets.length === 1}
                    activeDot={{ r: 4 }}
                  />
                  <Area
                    dataKey="tool_calls"
                    name={tr("工具调用")}
                    type="linear"
                    stroke={SECONDARY}
                    strokeWidth={2}
                    strokeDasharray="5 3"
                    fill="transparent"
                    isAnimationActive={false}
                    dot={buckets.length === 1}
                    activeDot={{ r: 4 }}
                  />
                  {selected && (
                    <ReferenceLine x={selected.stamp} stroke="var(--muted-foreground)" strokeDasharray="3 3" />
                  )}
                </AreaChart>
              </ResponsiveContainer>}
            </div>
          ) : (
            <ChartEmpty text={emptyText} />
          )}
          <div className="progress-bucket-control">
            <label htmlFor={`${gradientId}-bucket`}>{tr("时段明细")}</label>
            <select
              id={`${gradientId}-bucket`}
              value={selected?.start ?? ""}
              onChange={(event) => selectBucket(event.target.value)}
              disabled={!buckets.length}
            >
              <option value="">{tr("整个所选时段")}</option>
              {buckets.map((bucket) => (
                <option key={bucket.start} value={bucket.start}>
                  {bucketLabel(bucket)}
                </option>
              ))}
            </select>
          </div>
          <p className="progress-source">
            {tr("调用数按发生时间分桶；工具调用包含未执行的预检拒绝，不代表任务完成率。")}
          </p>
        </section>

        <section className="progress-panel progress-state-panel" aria-label={tr("当前工作分布")}>
          <div className="progress-panel-heading">
            <h3>{tr("当前工作分布")}</h3>
            <span>{tr("{{v0}} 项", { v0: data ? count(stateTotal) : "—" })}</span>
          </div>
          <p className="progress-panel-note">{tr("当前快照，不随趋势时段切换")}</p>
          {stateTotal > 0 ? (
            <div className="progress-state-bars">
              {data?.states
                .filter((state) => state.count > 0)
                .map((state) => (
                  <div className="progress-state-row" data-state={state.key} key={state.key}>
                    <span>{stateLabel(state.key)}</span>
                    <div className="progress-bar-track" aria-hidden="true">
                      <div style={{ width: `${(state.count / stateTotal) * 100}%` }} />
                    </div>
                    <bdi>{count(state.count)}</bdi>
                  </div>
                ))}
            </div>
          ) : (
            <p className="progress-inline-empty">{data ? tr("暂无工作项") : unavailableText}</p>
          )}
          {summary && (
            <div className="progress-state-footer">
              <span>
                {tr("实际执行工具")}
                <bdi>{count(summary.executed_tools)}</bdi>
              </span>
              <span>
                {tr("工具错误")}
                <bdi>{count(summary.tool_errors)}</bdi>
              </span>
              <small>{tr("以上两项为所选时段统计")}</small>
            </div>
          )}
        </section>
      </div>

      {selected && (
        <div className="progress-selection" aria-live="polite">
          <span>{bucketLabel(selected)}</span>
          <span>{tr("模型调用 {{v0}} 次", { v0: count(selected.model_calls) })}</span>
          <span>{tr("工具调用 {{v0}} 次", { v0: count(selected.tool_calls) })}</span>
          <span>{tr("登记发现 {{v0}} 项", { v0: count(selected.registered_findings) })}</span>
          <span>{tr("Token {{v0}}", { v0: count(selected.total_tokens) })}</span>
        </div>
      )}

      <div className="progress-bottom-grid">
        <section className="progress-panel" aria-label={tr("Token 消耗趋势")}>
          <div className="progress-panel-heading">
            <h3>{tr("Token 消耗趋势")}</h3>
            <span>
              {intervalText} · {tr("Token")}
            </span>
          </div>
          {buckets.length && summary && summary.model_calls > 0 ? (
            <div className="progress-chart progress-mini-chart" dir="ltr">
              {viewport.ready && <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <AreaChart data={buckets} margin={{ top: 12, right: 10, bottom: 0, left: 0 }} accessibilityLayer>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis
                    dataKey="stamp"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={tick}
                    minTickGap={45}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    width={45}
                    allowDecimals={false}
                    tickFormatter={compact}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={labelTooltip}
                    formatter={(value, name) => [count(Number(value)), name]}
                  />
                  <Area
                    dataKey="total_tokens"
                    name={tr("Token 合计")}
                    type="linear"
                    stroke={PRIMARY}
                    fill={PRIMARY}
                    fillOpacity={0.1}
                    strokeWidth={2}
                    isAnimationActive={false}
                    dot={buckets.length === 1}
                  />
                  {selected && (
                    <ReferenceLine x={selected.stamp} stroke="var(--muted-foreground)" strokeDasharray="3 3" />
                  )}
                </AreaChart>
              </ResponsiveContainer>}
            </div>
          ) : (
            <ChartEmpty text={tokenEmptyText} />
          )}
          <p className="progress-source">{tr("未缓存输入、输出、缓存读取与写入之和；不等同于计费金额。")}</p>
        </section>
        <section className="progress-panel progress-milestone-panel" aria-label={tr("关键进展")}>
          <div className="progress-panel-heading">
            <h3>{tr("关键进展")}</h3>
            <span>{selected ? tr("已选时段") : rangeLabel}</span>
          </div>
          {milestones.length ? (
            <ol className="progress-milestones">
              {milestones.map((milestone) => (
                <li key={`${milestone.kind}-${milestone.id}-${milestone.at}`}>
                  <time dateTime={milestone.at}>{clock(milestone.at, true)}</time>
                  <Link
                    href={
                      milestone.kind === "finding_registered"
                        ? `/function/findings/detail?id=${encodeURIComponent(milestone.id)}&context_task=${encodeURIComponent(taskId)}`
                        : `/function/tasks/detail/?id=${encodeURIComponent(taskId)}&tab=sessions&intent=${encodeURIComponent(milestone.id)}`
                    }
                  >
                    <span>
                      {milestoneLabel(milestone.kind)} <bdi>#{milestone.id}</bdi>
                    </span>
                    <ArrowUpRightIcon aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <p className="progress-inline-empty">
              {!data ? unavailableText : selected ? tr("最近记录中未包含该时段进展") : tr("暂无近期关键进展")}
            </p>
          )}
          <p className="progress-source">
            {tr("展示所选范围最近 {{v0}} 条登记与工作状态变化；选取图中时段可筛选。", {
              v0: 8,
            })}
          </p>
        </section>
      </div>

      <section className="progress-panel progress-traffic-panel" aria-label={tr("请求活动")}>
        <div className="progress-panel-heading">
          <h3>{tr("请求活动")}</h3>
          <span>
            {traffic?.available ? tr("{{v0}} 条采集记录", { v0: count(traffic.total) }) : tr("采集记录不可用")}
          </span>
        </div>
        {traffic?.available && traffic.has_data && trafficBuckets.length ? (
          <div className="progress-chart progress-traffic-chart" dir="ltr">
            {viewport.ready && <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={trafficBuckets} margin={{ top: 8, right: 10, bottom: 0, left: 0 }} accessibilityLayer>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                <XAxis
                  dataKey="stamp"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={tick}
                  minTickGap={45}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  width={40}
                  allowDecimals={false}
                  tickFormatter={compact}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={labelTooltip}
                  formatter={(value) => [count(Number(value)), tr("采集记录")]}
                />
                <Area
                  dataKey="count"
                  name={tr("采集记录")}
                  type="linear"
                  stroke={SECONDARY}
                  fill={SECONDARY}
                  fillOpacity={0.08}
                  strokeWidth={2}
                  isAnimationActive={false}
                  dot={trafficBuckets.length === 1}
                />
              </AreaChart>
            </ResponsiveContainer>}
          </div>
        ) : (
          <p className="progress-inline-empty">
            {!data
              ? loading
                ? tr("加载中…")
                : tr("请求活动不可用")
              : traffic?.available
                ? tr("所选时段暂无采集请求记录")
                : tr("当前任务的请求采集记录不可用。")}
          </p>
        )}
        <p className="progress-source">
          {tr("按采集记录时间聚合，包含 wire/plaintext 视图、重试和跳转；不等同实际 HTTP 请求数、唯一接口数或时延。")}
        </p>
      </section>

      <footer className="progress-range-note">
        <span>
          {data ? `${clock(data.window.start, true)} – ${clock(data.window.end, true)} · ${intervalText}` : rangeLabel}
        </span>
        {data?.window.end_basis === "updated_at_legacy" && (
          <span>{tr("历史任务缺少结束时间，范围截止于最后状态更新时间。")}</span>
        )}
        {data && <span>{tr("读取于 {{v0}}", { v0: clock(data.captured_at, true) })}</span>}
      </footer>
    </section>
  );
}
