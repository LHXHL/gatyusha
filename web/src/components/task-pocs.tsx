"use client";
import { HelpButton } from "@/components/user-guide";

import { useEffect, useState } from "react";

import { BookOpen } from "lucide-react";

import { PocDetails } from "@/components/poc-details";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { http } from "@/lib/api";

type Candidate = {
  id: number;
  entry_id: string;
  title: string;
  source_key: string;
  native_id: string;
  product: string;
  version: string;
  url: string;
  applicability: string;
  reason: string;
  active: boolean;
  observation_ids: number[];
  linked_intents: number;
  linked_facts: number;
};
type Results = {
  items: Candidate[];
  total: number;
  state: {
    snapshot_id: string;
    revision: number;
    planner_revision: number;
    gaps: object;
    settlement_outcome: string;
  } | null;
};
export function TaskPocs({ taskId }: { taskId: number }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Results | null>(null);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [error, setError] = useState("");
  const [showStatus, setShowStatus] = useState(false);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () => {
      void http<Results>(`/pocs/candidates?task_id=${taskId}&q=${encodeURIComponent(query)}&offset=${offset}`)
        .then((d) => {
          if (alive) {
            setData(d);
            setError("");
          }
        })
        .catch((e: unknown) => {
          if (alive) setError(e instanceof Error ? e.message : String(e));
        });
    };
    const timeout = setTimeout(load, 250),
      timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearTimeout(timeout);
      clearInterval(timer);
    };
  }, [open, taskId, query, offset]);
  const emptyStateText = data ? "当前任务尚未固定 PoC 库快照，或未启用知识供给。" : "正在加载候选及任务快照…";
  return (
    <div>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <BookOpen />
        PoC 候选与采用依据
      </Button>
      <Sheet
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setSelected(null);
        }}
      >
        <SheetContent className="settings-detail-sheet overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>任务 PoC</SheetTitle>
            <SheetDescription className="sr-only">操作与参数说明</SheetDescription><HelpButton topic="pocs" />
          </SheetHeader>
          <div className="space-y-4 p-5">
            {selected ? (
              <>
                <Button variant="outline" onClick={() => setSelected(null)}>
                  返回候选
                </Button>
                <PocDetails entryId={selected.entry_id} taskId={taskId} candidateId={selected.id} />
              </>
            ) : (
              <>
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                <Input
                  aria-label="搜索任务 PoC 候选"
                  placeholder="名称、CVE、产品"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setOffset(0);
                  }}
                />
                {data?.state ? (
                  <div className="space-y-1 text-muted-foreground text-xs">
                    <p>
                      库快照 {data.state.snapshot_id.slice(0, 16)} · 候选修订 {data.state.revision} · 规划已审阅{" "}
                      {data.state.planner_revision}
                    </p>
                    <Button variant="ghost" size="sm" onClick={() => setShowStatus((v) => !v)}>
                      {showStatus ? "关闭状态" : "查看匹配状态"}
                    </Button>
                    {showStatus && (
                      <pre className="whitespace-pre-wrap break-all">
                        {JSON.stringify({ gaps: data.state.gaps, settlement: data.state.settlement_outcome }, null, 2)}
                      </pre>
                    )}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">{emptyStateText}</p>
                )}
                {data?.items.map((c) => (
                  <div key={c.id} className="space-y-2 border-b py-4 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <Button
                        variant="link"
                        className="h-auto whitespace-normal px-0 text-left"
                        onClick={() => setSelected(c)}
                      >
                        {c.title}
                      </Button>
                      <Badge variant="outline">
                        {({ matched: "版本条件符合", excluded: "版本条件排除" } as Record<string, string>)[
                          c.applicability
                        ] ?? "条件待核对"}
                      </Badge>
                    </div>
                    <p className="break-all text-xs">
                      {c.product} {c.version || "版本未知"} · {c.url}
                    </p>
                    <p className="text-xs">
                      候选 #{c.id} · 指纹 {c.observation_ids.join(", ")} · 关联意图 {c.linked_intents} · 关联事实{" "}
                      {c.linked_facts}
                    </p>
                  </div>
                ))}
                {data?.state && !data.total && <p className="text-muted-foreground text-sm">暂无关联候选</p>}
                <div className="flex items-center gap-3 text-xs">
                  <span>共 {data?.total ?? 0} 项</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!offset}
                    onClick={() => setOffset(Math.max(0, offset - 20))}
                  >
                    上一页
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={offset + 20 >= (data?.total ?? 0)}
                    onClick={() => setOffset(offset + 20)}
                  >
                    下一页
                  </Button>
                </div>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
