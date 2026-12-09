"use client";
import * as React from "react";
import { api, type Delivery } from "@/lib/api";
import { MOCK } from "@/lib/mock/enabled";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";

function useSample<T>(read: () => Promise<T>, ms: number) {
  const [value, setValue] = React.useState<T | null | undefined>(undefined);
  React.useEffect(() => {
    if (MOCK) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    async function tick() {
      if (!document.hidden) {
        try {
          const result = await read();
          if (live) setValue(result);
        } catch {
          if (live) setValue(null);
        }
      }
      if (live) timer = setTimeout(tick, ms);
    }
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [read, ms]);
  return value;
}

export function DeliveryNotice({ delivery }: { delivery?: Delivery | null }) {
  useUILanguage();
  if (!delivery?.state) return null;
  return (
    <div role="status" className="px-3 py-2 text-sm text-muted-foreground">
      {delivery.state === "delayed"
        ? tr("消息同步延迟，正在重试，无需重复发送")
        : delivery.state === "reply"
          ? tr("本轮已结束，正在同步结果")
          : tr("正在同步消息")}
      {delivery.preview && (
        <div className="mt-2 whitespace-pre-wrap break-words text-foreground">
          <small>{tr("临时预览，以同步后的记录为准")}</small>
          <p>{delivery.preview}</p>
        </div>
      )}
    </div>
  );
}
export function TaskDeliveryNotice({ task }: { task: string }) {
  const read = React.useCallback(() => api.taskDelivery(task), [task]);
  return <DeliveryNotice delivery={useSample(read, 3000)} />;
}
export function ProjectionStatus() {
  useUILanguage();
  const s = useSample(api.projectionStatus, 10000);
  if (s === undefined) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2 text-xs text-muted-foreground">
      <strong>{tr("消息同步")}</strong>
      {!s ? (
        tr("状态暂不可用")
      ) : (
        <>
          <span>
            {tr("待处理")} {s.pending}
          </span>
          <span>
            {tr("最长等待")} {s.oldest_seconds == null ? "—" : Math.max(0, Math.round(s.oldest_seconds)) + "s"}
          </span>
          <span>
            {tr("受阻运行")} {s.blocked_runs} · {tr("序号缺口")} {s.gaps}
          </span>
          <span>
            {tr("本进程平均速度")} {s.processed_per_second.toFixed(2)}/s
          </span>
          <span>
            {tr("超时")} {s.timeouts} · {tr("重试")} {s.retries}
          </span>
          <span>
            {tr("最近同步")} {s.last_success ? new Date(s.last_success).toLocaleString() : "—"}
          </span>
          {s.reconciling && <span>{tr("正在核对历史记录")}</span>}
        </>
      )}
    </div>
  );
}
