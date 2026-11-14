"use client";
import { HelpButton } from "@/components/user-guide";
import {TaskCodeAnalysis} from "@/components/reverse-analysis";
import {TaskNetworkStatus} from "@/components/network-mode";

import * as React from "react";
import {TaskProgressStatus} from "@/components/task-progress-status";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import {
  ArchiveIcon,
  ArrowLeftIcon,
  BrainIcon,
  CheckIcon,
  CircleAlertIcon,
  PauseIcon,
  PlayIcon,
  MessageSquare,
  LayoutDashboard,
  GitBranch,
  Radio,
  ShieldCheck,
  RotateCw,
  Network,
  AppWindow,
  Boxes,
  ListTree,
  ShieldAlert,
  FileText,
} from "lucide-react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/status-badge";
import { BusinessModelingPanel } from "@/components/business-modeling-panel";
import { TaskLLMProfileChain } from "@/components/task-llm-profile-chain";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, http } from "@/lib/api";
import type { LLMProfile, Task } from "@/lib/types";

import { AssetsTab } from "./_tabs/assets-tab";
import { BroadcastTab } from "./_tabs/broadcast-tab";
import { CoverageGraphTab } from "./_tabs/coverage-graph-tab";
import { FindingsTab } from "./_tabs/findings-tab";
import { GraphTab } from "./_tabs/graph-tab";
import { InterceptTab } from "./_tabs/intercept-tab";
import { OverviewTab } from "./_tabs/overview-tab";
import { ReportTab } from "./_tabs/report-tab";
import { RetestsTab } from "./_tabs/retests-tab";
import { TaskBrowserPanel, useTaskBrowserSessions } from "@/components/task-browser-panel";
import { SessionsTab } from "./_tabs/sessions-tab";

const TABS = [
  { value: "sessions", label: "任务对话", icon: MessageSquare },
  { value: "browser", label: "任务浏览器", icon: AppWindow },
  { value: "overview", label: "任务概览", icon: LayoutDashboard },
  { value: "modeling", label: "业务建模", icon: Network },
  { value: "graph", label: "执行路径", icon: GitBranch },
  { value: "broadcast", label: "实时动态", icon: Radio },
  { value: "findings", label: "漏洞发现", icon: ShieldCheck },
  { value: "retests", label: "复测验证", icon: RotateCw },
  { value: "assets", label: "资产清单", icon: Boxes },
  { value: "coverage", label: "覆盖视图", icon: ListTree },
  { value: "intercept", label: "执行审批", icon: ShieldAlert },
  { value: "report", label: "任务报告", icon: FileText },
];

function taskProfileIDs(task: Task): string[] {
  if (task.llm_profile_ids && task.llm_profile_ids.length > 0) {
    return task.llm_profile_ids.map(String);
  }
  return task.llm_profile_id ? [String(task.llm_profile_id)] : [];
}

function TaskLLMControl({ task, profiles, onUpdated }: { task: Task; profiles: LLMProfile[]; onUpdated: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [profileIDs, setProfileIDs] = React.useState<string[]>(() => taskProfileIDs(task));
  const [activeProfileID, setActiveProfileID] = React.useState(
    task.active_llm_profile_id ? String(task.active_llm_profile_id) : (taskProfileIDs(task)[0] ?? ""),
  );
  const [saving, setSaving] = React.useState(false);
  const popoverContentRef = React.useRef<HTMLDivElement>(null);

  const chain = taskProfileIDs(task);
  const exhausted = task.llm_failover_state === "chain_exhausted";
  // 任何状态都可以改链,终态也不例外:任务结束后主 Agent 对话仍走这条链,
  // 链上模型出问题时必须能换掉,否则已完成任务就没法继续交互。
  const terminal = ["done", "failed", "timeout"].includes(task.status);
  // A null active profile on an exhausted, non-empty chain is a persisted end
  // cursor. Keep the status display honest; choosing the first profile is only
  // the editor's reset draft and does not mean it is currently active.
  let activeID = chain[0] ?? "";
  if (exhausted) activeID = "";
  if (task.active_llm_profile_id) activeID = String(task.active_llm_profile_id);
  const activeProfile = profiles.find((profile) => profile.id === activeID);
  const currentLabel = exhausted
    ? "配置链已耗尽"
    : (activeProfile?.name ?? (activeID ? `配置 #${activeID}` : "跟随默认配置"));
  const activeIndex = chain.indexOf(activeID);
  const backupCount = activeIndex >= 0 ? Math.max(0, chain.length - activeIndex - 1) : 0;
  const currentTitle = [currentLabel, activeProfile?.model, backupCount > 0 ? `${backupCount} 个备用` : ""]
    .filter(Boolean)
    .join(" · ");
  let editorDescription = "调整顺序或当前配置后，将从下一次 LLM 调用开始生效。";
  if (terminal) editorDescription = "任务已结束，改动只影响后续的主 Agent 对话。";
  let saveLabel = "保存";
  if (exhausted) saveLabel = "保存并重置";
  if (saving) saveLabel = "保存中";

  const syncDraft = React.useCallback(() => {
    const next = taskProfileIDs(task);
    setProfileIDs(next);
    setActiveProfileID(task.active_llm_profile_id ? String(task.active_llm_profile_id) : (next[0] ?? ""));
  }, [task]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) syncDraft();
  };

  const handleProfileIDsChange = (next: string[]) => {
    setProfileIDs(next);
    setActiveProfileID((current) => (next.includes(current) ? current : (next[0] ?? "")));
  };

  const save = async () => {
    setSaving(true);
    try {
      const result = await api.updateTaskLLMProfiles(
        task.id,
        profileIDs.map(Number),
        activeProfileID ? Number(activeProfileID) : undefined,
      );
      if (result.switch_event) {
        toast.info(result.switch_event.summary, { id: `task-${task.id}-llm-${result.switch_event.seq}` });
      } else {
        toast.success(
          result.reopened_intents > 0
            ? `LLM 配置已更新，并恢复 ${result.reopened_intents} 条额度阻塞意图`
            : "LLM 配置已更新",
        );
      }
      setOpen(false);
      onUpdated();
    } catch (error) {
      toast.error("更新失败：" + (error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant={exhausted ? "destructive" : "outline"}
          aria-label="查看或切换任务 LLM 配置"
          title={currentTitle}
        >
          <BrainIcon data-icon="inline-start" />
          <span className="hidden max-w-36 truncate lg:inline">{currentLabel}</span>
          {backupCount > 0 && <span className="hidden text-muted-foreground xl:inline">+{backupCount}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent ref={popoverContentRef} align="start" className="w-[min(28rem,calc(100vw-2rem))] gap-4 p-4">
        <PopoverHeader>
          <PopoverTitle>任务 LLM 配置链</PopoverTitle>
          <PopoverDescription>{editorDescription}</PopoverDescription>
        </PopoverHeader>

        {exhausted && (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>配置链额度已耗尽</AlertTitle>
            <AlertDescription>
              {task.llm_failover_reason ?? "所有已选配置均被判定为额度不足。保存配置链可重置故障状态。"}
            </AlertDescription>
          </Alert>
        )}

        <TaskLLMProfileChain
          profiles={profiles}
          value={profileIDs}
          onValueChange={handleProfileIDsChange}
          activeProfileId={activeProfileID}
          onActiveProfileChange={setActiveProfileID}
          inputId="task-llm-profiles"
          disabled={saving}
          portalContainer={popoverContentRef}
        />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
            关闭
          </Button>
          <Button type="button" size="sm" onClick={save} disabled={saving}>
            {saving && <Spinner data-icon="inline-start" />}
            {saveLabel}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function TaskDetailInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const [task, setTask] = React.useState<Task | null>(null);
  const [paused, setPaused] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [tab, setTab] = React.useState(()=>TABS.some(t=>t.value===searchParams.get("tab"))?searchParams.get("tab")!:"sessions");
  const [interceptPendingCount, setInterceptPendingCount] = React.useState(0);
  const [profiles, setProfiles] = React.useState<LLMProfile[]>([]);
  const [archiving, setArchiving] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);
  const executing = task?.status === "running" && !paused && !task.queued && !stopping;
  const browsers = useTaskBrowserSessions(id, !!id);
  const browserCount = browsers.sessions.length;
  const loginRequested = browserCount > 0 && browsers.sessions.some((session) => session.loginRequested);

  React.useEffect(() => {
    api
      .llmProfiles()
      .then(setProfiles)
      .catch(() => setProfiles([]));
  }, []);

  React.useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .interceptTask(id)
        .then((rows) => {
          if (alive) setInterceptPendingCount(rows.filter((r) => r.status === "pending").length);
        })
        .catch(() => {
          // Polling is best-effort; the next interval retries automatically.
        });
    void load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [id]);

  const taskLoadInFlight = React.useRef<string | null>(null);
  const load = React.useCallback(() => {
    if (taskLoadInFlight.current === id) return;
    taskLoadInFlight.current = id;
    Promise.all([api.task(id), api.stats(id).catch(() => null)])
      .then(([task, s]) => {
        if (taskLoadInFlight.current !== id) return;
        const base = { ...task };
        const at = s?.active_task;
        if (at) {
          base.in_flight = at.in_flight;
          base.goals_total = at.goals_total;
          base.goals_met = at.goals_met;
          base.engine_mode = s?.engine_mode ?? at.engine_mode;
          base.paused = at.paused;
        }
        setTask(base);
        setPaused(at?.paused ?? base.paused ?? false);
      })
      .catch(() => {
        // Keep the last rendered task state during a transient poll failure.
      })
      .finally(() => {
        if (taskLoadInFlight.current === id) {
          taskLoadInFlight.current = null;
          setLoaded(true);
        }
      });
  }, [id]);
  React.useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  async function togglePause() {
    if (task && ["done", "failed", "timeout"].includes(task.status)) return;
    const next = !paused;
    try {
      await api.controlTask(id, next ? "pause" : "resume");
      setPaused(next);
      toast.success(next ? "已暂停探索" : "已恢复探索");
    } catch (e) {
      toast.error("操作失败：" + (e as Error).message);
    }
  }

  async function stopTask() {
    if (stopping) return;
    setStopping(true);
    try {
      await http("/tasks/" + encodeURIComponent(id) + "/stop", { method: "POST" });
      toast.success("Worker 已停止，现有报告已保存");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "停止任务失败");
    } finally {
      setStopping(false);
      load();
    }
  }

  async function archiveTask() {
    if (!task || archiving) return;
    setArchiving(true);
    try {
      await api.archiveTask(task.id);
      toast.success("任务已加入归档队列");
      router.push("/function/tasks");
    } catch (error) {
      toast.error(`归档失败：${(error as Error).message}`);
      setArchiving(false);
    }
  }

  if (!task) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-muted-foreground">{loaded ? `任务 ${id} 已被删除、归档或不存在` : "加载中…"}</p>
        {loaded && (
          <Button asChild variant="outline">
            <Link href="/function/tasks">
              <ArrowLeftIcon /> 返回任务列表
            </Link>
          </Button>
        )}
      </div>
    );
  }

  const completed = task.status === "done";
  const terminal = ["done", "failed", "timeout"].includes(task.status);
  const archiveLifecycleEligible = terminal || paused || task.status === "paused";
  const canArchive = archiveLifecycleEligible && !task.archive_blocked_by_task_id;
  let archiveDisabledReason = task.queued ? "排队中的任务必须先暂停" : "运行中的任务必须先暂停";
  if (archiveLifecycleEligible && task.archive_blocked_by_task_id) {
    archiveDisabledReason = `任务被未归档任务 #${task.archive_blocked_by_task_id} 直接继承，请先归档依赖任务`;
  }
  let controlVariant: "default" | "secondary" | "outline" = "outline";
  let controlIcon = <PauseIcon data-icon="inline-start" />;
  let controlLabel = "暂停";
  if (terminal) {
    controlVariant = "secondary";
    controlIcon = <CheckIcon data-icon="inline-start" />;
    controlLabel = completed ? "已完成" : "已结束";
  } else if (paused) {
    controlVariant = "default";
    controlIcon = <PlayIcon data-icon="inline-start" />;
    controlLabel = "恢复";
  }
  const archiveTrigger = (
    <Button
      size="icon-sm"
      variant="ghost"
      disabled={!canArchive || archiving}
      aria-label={canArchive ? "归档任务" : archiveDisabledReason}
    >
      {archiving ? <Spinner /> : <ArchiveIcon />}
    </Button>
  );

  return (
    <Tabs
      orientation="vertical"
      value={tab}
      onValueChange={setTab}
      className="task-shell flex min-h-0 flex-1 flex-col gap-0"
    >
      {/* Top fixed area */}
      <header className="task-shell-header flex shrink-0 flex-col gap-2 px-4 py-3 lg:px-6">
        <div className="flex items-center gap-2">
          <SidebarTrigger className="-ml-1 md:hidden" />
          <Button asChild variant="ghost" size="icon" className="size-7">
            <Link href="/function/tasks">
              <ArrowLeftIcon />
            </Link>
          </Button>
          <HelpButton compact topic={tab === "browser" ? "browser" : tab === "modeling" ? "modeling" : tab === "assets" || tab === "coverage" ? "assets" : tab === "intercept" ? "intercept" : ["findings","retests","graph","report"].includes(tab) ? "findings" : "tasks"} />
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold" title={task.name || task.description}>
            {task.name || task.description}
          </h1>
          <Button variant="ghost" size="sm" onClick={()=>router.push(`/function/workspace/?path=${encodeURIComponent(`tasks/${id}`)}`)}>工作文件</Button>
          <code className="hidden rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline">
            {task.id}
          </code>
          <Separator orientation="vertical" className="mx-1 hidden h-4 sm:block" />
          <TaskLLMControl task={task} profiles={profiles} onUpdated={load} />
          <StatusBadge domain="task" value={terminal?task.status:paused?"paused":task.queued?"queued":task.status} dot />
          {canArchive ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>{archiveTrigger}</AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>归档任务 #{task.id}？</AlertDialogTitle>
                  <AlertDialogDescription>
                    任务图谱、关联记录、独占资产与流量、工作文件和 LLM
                    历史将压缩到冷存储。归档完成后可在任务列表的“已归档”页还原。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void archiveTask()}>确认归档</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex">{archiveTrigger}</span>
              </TooltipTrigger>
              <TooltipContent>{archiveDisabledReason}</TooltipContent>
            </Tooltip>
          )}
          <Button size="sm" variant={controlVariant} onClick={togglePause} disabled={terminal || stopping}>
            {controlIcon}
            {controlLabel}
          </Button>
          {(!terminal || stopping) && <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="outline" disabled={stopping}>{stopping ? "正在停止…" : "停止任务"}</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>停止当前任务？</AlertDialogTitle>
                <AlertDialogDescription>取消运行中的 Worker 和浏览器操作，并保存已有发现和报告。</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction onClick={() => void stopTask()}>确认停止</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>}
        </div>
        <p className="truncate text-xs text-muted-foreground">{task.goal}</p>
        <TaskNetworkStatus task={task}/>
        <TaskCodeAnalysis taskId={task.id}/>
        <TaskProgressStatus task={task}/>
        {!!task.modeling_pending&&<p className="text-xs text-muted-foreground">业务建模在后台更新，当前测试继续执行。</p>}
        {!!task.modeling_unavailable&&<p className="text-xs text-muted-foreground">部分业务模型暂不可用，可在“业务建模”查看原因或重试。</p>}
      </header>

      <div className="task-shell-body flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="task-view-nav shrink-0" aria-label="任务工作区导航">
          <label className="task-mobile-selector md:hidden">
            <span className="sr-only">任务视图</span>
            <select aria-label="任务视图" value={tab} onChange={(event) => setTab(event.target.value)}>
              {TABS.map((view) => (
                <option key={view.value} value={view.value}>
                  {view.label}{view.value === "browser" && browserCount > 0 ? " (" + browserCount + ")" : ""}
                  {view.value === "intercept" && interceptPendingCount > 0 ? ` (${interceptPendingCount})` : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="hidden md:block">

            <TabsList className="task-view-tabs" aria-label="任务视图目录">
              {TABS.map((view) => (
                <TabsTrigger key={view.value} value={view.value} className="task-view-tab">
                  <view.icon className="size-4 shrink-0" />
                  <span className="flex-1 text-left">{view.label}</span>
                  {view.value === "browser" && browserCount > 0 && <span className="task-approval-count">{browserCount}</span>}
                  {view.value === "intercept" && interceptPendingCount > 0 && (
                    <span className="task-approval-count">
                      {interceptPendingCount > 99 ? "99+" : interceptPendingCount}
                    </span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </aside>
        {/* Tab content */}
        <div data-view={tab} className="task-view-content min-h-0 min-w-0 flex-1 overflow-auto p-4 lg:p-5">
          <TabsContent value="sessions" className="mt-0 h-full min-h-0">
            {browserCount > 0 && <div className="mb-2 flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs">
              <span>{loginRequested ? "Worker 正在等待人工登录" : browserCount + " 个 Worker 浏览器会话"}</span>
              <Button size="sm" variant="ghost" onClick={() => setTab("browser")}>{loginRequested ? "前往接管" : "查看或接管"}</Button>
            </div>}
            <SessionsTab taskId={id} taskRunning={executing} />
          </TabsContent>
          <TabsContent value="browser" className="mt-0"><TaskBrowserPanel key={id} taskId={id} active={executing} feed={browsers} /></TabsContent>
          <TabsContent value="overview" className="mt-0">
            <OverviewTab taskId={id} />
          </TabsContent>
          <TabsContent value="modeling" className="mt-0"><BusinessModelingPanel key={id} taskId={id}/></TabsContent>
          <TabsContent value="graph" className="mt-0 h-full min-h-0">
            <GraphTab taskId={id} />
          </TabsContent>
          <TabsContent value="broadcast" className="mt-0">
            <BroadcastTab taskId={id} />
          </TabsContent>
          <TabsContent value="findings" className="mt-0">
            <FindingsTab taskId={id} />
          </TabsContent>
          <TabsContent value="retests" className="mt-0">
            <RetestsTab key={id} taskId={id} />
          </TabsContent>
          <TabsContent value="assets" className="mt-0">
            <AssetsTab taskId={id} />
          </TabsContent>
          <TabsContent value="coverage" className="mt-0">
            <CoverageGraphTab taskId={id} coverageEnabled={task?.coverage_enabled !== false} />
          </TabsContent>
          <TabsContent value="intercept" className="mt-0">
            <InterceptTab taskId={id} />
          </TabsContent>
          <TabsContent value="report" className="mt-0">
            <ReportTab taskId={id} />
          </TabsContent>
        </div>
      </div>
    </Tabs>
  );
}

// useSearchParams must sit under a Suspense boundary for static export.
export default function TaskDetailPage() {
  return (
    <React.Suspense fallback={null}>
      <TaskDetailInner />
    </React.Suspense>
  );
}
