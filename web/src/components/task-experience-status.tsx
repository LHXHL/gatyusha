"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { http } from "@/lib/api";
import { experienceOutcomes, experienceStates, type TaskExperienceState } from "@/lib/experience";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { HelpButton } from "@/components/user-guide";

export function TaskExperienceStatus({ taskId }: { taskId: string }) {
  const [state, setState] = useState<TaskExperienceState | null>(null),
    [open, setOpen] = useState(false),
    [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    setState(null);
    setOpen(false);
    const load = () => {
      if (document.visibilityState === "hidden") return;
      http<TaskExperienceState>(`/tasks/${taskId}/experience`)
        .then((value) => {
          if (alive) {
            setState(value);
            setError(false);
          }
        })
        .catch(() => {
          if (alive) setError(true);
        });
    };
    load();
    const timer = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [taskId]);
  if (error) return <div className="col-span-full py-2 text-xs text-muted-foreground">经验状态暂不可用</div>;
  if (!state) return null;
  const summary = state.summary;
  return (
    <section aria-label="经验回环" className="col-span-full border-b border-border/60 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="inline-flex items-center gap-1 font-medium">经验回环<HelpButton compact topic="experiences" section="任务中的经验回环" label="经验回环说明" /></span>
        <span className="text-muted-foreground">
          匹配 <b className="text-foreground">{summary.delivered}</b>
        </span>
        <span className="text-muted-foreground">
          采用 <b className="text-foreground">{summary.adopted}</b>
        </span>
        <span className="text-muted-foreground">
          验证有效 <b className="text-foreground">{summary.helpful}</b>
        </span>
        <span className="text-muted-foreground">
          沉淀 <b className="text-foreground">{summary.learned}</b>
        </span>
        <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "收起" : "查看记录"}
        </Button>
      </div>
      {open && (
        <div className="mt-3 space-y-2 text-xs text-muted-foreground">
          {!state.deliveries.length && !state.produced.length && <p>暂无适用经验，任务按正常流程探索。</p>}
          {state.deliveries.slice(0, 5).map((e, index) => (
            <div key={`${e.entry_id}-${e.intent_id}-${index}`} className="flex flex-wrap gap-x-3 gap-y-1">
              <span className="text-foreground">{e.title}</span>
              <Link href={`/function/tasks/detail/?id=${e.source_task_id}`} className="hover:text-foreground">
                来源任务 #{e.source_task_id}
              </Link>
              <span>{experienceStates[e.state]}</span>
            </div>
          ))}
          {state.uses.slice(0, 5).map((u) => (
            <div key={u.id}>
              意图 #{u.intent_id} · {experienceOutcomes[u.outcome] ?? u.outcome} · {u.title}
              {u.feedback && `：${u.feedback}`}
            </div>
          ))}
          {state.produced.slice(0, 3).map((e) => (
            <div key={e.id}>
              本任务沉淀 · {e.title} · {experienceStates[e.state]}
            </div>
          ))}
          {state.consolidation?.state === "queued" && <p>正在整理本任务经验。</p>}
          {state.consolidation?.state === "failed" && (
            <div className="flex items-center gap-2">
              <span>经验整理失败，原始任务与报告已保留。</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void http(`/tasks/${taskId}/experience/retry`, { method: "POST" })
                    .then(() => {
                      toast.success("已加入重试队列");
                      setState({ ...state, consolidation: { state: "queued", attempts: 0, error: "" } });
                    })
                    .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
                }
              >
                重试
              </Button>
            </div>
          )}
          <Link href="/system/experiences" className="inline-block text-foreground hover:underline">
            管理经验库
          </Link>
        </div>
      )}
    </section>
  );
}
