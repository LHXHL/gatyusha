"use client";
import { BusinessInterfaces } from "@/components/business-assets";
import { FreescopeFields } from "@/components/freescope-fields";
import type { FreescopeOptions } from "@/lib/types";
import { HelpButton } from "@/components/user-guide";

import * as React from "react";
import { SettingsDisclosure } from "@/components/settings-controls";
import { useTaskSectionActive } from "@/components/team-workspace/task-section";

import Link from "next/link";

import { ArrowUpRightIcon, DownloadIcon, Loader2Icon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  RecordSurface,
  SurfaceBody,
  SurfaceDescription,
  SurfaceHeader,
  SurfaceTitle,
} from "@/components/workbench-layout";
import { WorkspaceHeader } from "@/components/workspace-header";
import { api } from "@/lib/api";
import type { BusinessModel, BusinessModelDetail, ModelVersion } from "@/lib/business-models";
import type { Task } from "@/lib/types";

const triggerLabels = { initial: "测试前置", discovery: "发现新系统", manual: "手动发起" };
const statusLabels: Record<string, string> = {
  created: "待运行",
  running: "建模中",
  paused: "已暂停",
  done: "已完成",
  failed: "已停止 / 失败",
  timeout: "超时",
};
const eventLabels: Record<string, string> = {
  modeling_created: "创建建模任务",
  modeling_linked: "关联测试任务",
  modeling_submitted: "保存模型草稿",
  modeling_completed: "发布模型版本",
  modeling_entrance_checked: "目标入口检查通过",
  modeling_failed: "建模未完成，草稿已保留",
  modeling_timeout: "建模超时，草稿已保留",
};
function stamp(value: string) {
  return new Date(value).toLocaleString("zh-CN");
}
function modelStatus(m: BusinessModel) {
  return m.queued ? "排队中" : (statusLabels[m.status] ?? m.status);
}

export function BusinessModelingPanel({ taskId, initialId }: { taskId?: string; initialId?: string }) {
  const sectionActive = useTaskSectionActive();
  const detailOwner = React.useRef("");
  const [models, setModels] = React.useState<BusinessModel[] | null>(null);
  const [selected, setSelected] = React.useState(initialId ?? "");
  const [detail, setDetail] = React.useState<BusinessModelDetail | null>(null);
  const [version, setVersion] = React.useState<ModelVersion | null>(null);
  const [error, setError] = React.useState("");
  const [detailError, setDetailError] = React.useState("");
  const [refresh, setRefresh] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [freescope, setFreescope] = React.useState(false);
  const [freescopeOptions, setFreescopeOptions] = React.useState<FreescopeOptions>({});
  const [target, setTarget] = React.useState("");
  const [name, setName] = React.useState("");
  const [environment, setEnvironment] = React.useState("default");
  const [auth, setAuth] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [sourceTask, setSourceTask] = React.useState(taskId ?? "");
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [tab, setTab] = React.useState("overview");
  const [modelQuery, setModelQuery] = React.useState("");
  const reload = () => setRefresh((v) => v + 1);
  React.useEffect(() => {
    if (!sectionActive) return;
    let disposed = false,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const rows = await api.businessModels(taskId);
        if (disposed) return;
        setModels(rows);
        setError("");
        setSelected((current) =>
          rows.some((r) => String(r.task_id) === current) ? current : String(rows[0]?.task_id ?? ""),
        );
      } catch (e) {
        if (!disposed) setError((e as Error).message);
      } finally {
        if (!disposed) timer = setTimeout(() => void load(), 3000);
      }
    }
    void refresh;
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [taskId, refresh, sectionActive]);
  React.useEffect(() => {
    if (!sectionActive) return;
    if (!selected) {
      setDetail(null);
      return;
    }
    let disposed = false,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const row = await api.businessModel(selected);
        if (!disposed) {
          setDetail(row);
          setDetailError("");
        }
      } catch (e) {
        if (!disposed) setDetailError((e as Error).message);
      } finally {
        if (!disposed) timer = setTimeout(() => void load(), 3000);
      }
    }
    const owner = `${selected}:${refresh}`;
    if (detailOwner.current !== owner) {
      setDetail(null);
      setVersion(null);
      detailOwner.current = owner;
    }
    void refresh;
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [selected, refresh, sectionActive]);
  React.useEffect(() => {
    if (!createOpen || taskId) return;
    let live = true;
    void api
      .tasks()
      .then((r) => {
        if (live) setTasks(r.tasks.filter((t) => t.kind !== "modeling"));
      })
      .catch((e) => toast.error((e as Error).message));
    return () => {
      live = false;
    };
  }, [createOpen, taskId]);
  async function create(event: React.FormEvent) {
    event.preventDefault();
    setCreating(true);
    try {
      const r = await api.createBusinessModel({
        target,
        ...(!sourceTask ? { freescope, freescope_options: freescopeOptions } : {}),
        name,
        environment,
        auth_context: auth,
        reason,
        ...(sourceTask ? { task_id: Number(sourceTask) } : {}),
      });
      setSelected(String(r.task_id));
      setCreateOpen(false);
      setFreescope(false);
      setFreescopeOptions({});
      setTarget("");
      setName("");
      setReason("");
      reload();
      toast.success(r.created ? "业务建模任务已创建" : "已关联正在运行的建模任务");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCreating(false);
    }
  }
  async function control(action: "run" | "pause" | "resume" | "stop" | "retry") {
    setBusy(true);
    try {
      const r = await api.controlBusinessModel(selected, action, taskId);
      if (r.task_id) setSelected(String(r.task_id));
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function download(format: "json" | "yaml") {
    try {
      const text = await api.exportBusinessModel(selected, format, version ? String(version.id) : undefined),
        url = URL.createObjectURL(
          new Blob([text], { type: format === "json" ? "application/json" : "application/yaml" }),
        );
      const a = window.document.createElement("a");
      a.href = url;
      a.download = `business-model-${selected}${version ? `-v${version.id}` : ""}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function readVersion(id: string) {
    if (!id) {
      setVersion(null);
      return;
    }
    setBusy(true);
    try {
      setVersion(await api.businessModelVersion(id));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const shown = version ?? detail;
  const document = shown?.document ?? {};
  const paths = (document.paths ?? {}) as Record<string, Record<string, unknown>>;
  const entities = shown?.entities ?? [];
  const endpoints = Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([method]) => ["get", "post", "put", "patch", "delete", "head", "options", "trace"].includes(method))
      .map(([method, operation]) => ({ path, method, operation: operation as Record<string, unknown> })),
  );
  return (
    <div className="business-model-workspace flex min-w-0 flex-col gap-4">
      {!taskId && (
        <WorkspaceHeader
          title="业务建模"
          compact
          actions={
            <>
              {" "}
              <Button variant="outline" size="sm" onClick={reload}>
                <RefreshCwIcon />
                刷新
              </Button>
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <PlusIcon />
                新建建模
              </Button>
            </>
          }
        />
      )}
      {taskId && (
        <div className="workspace-toolbar flex justify-end gap-2">
          <>
            {" "}
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCwIcon />
              刷新
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <PlusIcon />
              新建建模
            </Button>
          </>
        </div>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)]">
        <RecordSurface>
          <SurfaceHeader>
            <SurfaceTitle>
              {taskId ? "本任务的系统" : "系统与入口"}
              {models ? ` · ${models.length}` : ""}
            </SurfaceTitle>
          </SurfaceHeader>
          <SurfaceBody className="flex max-h-[45rem] flex-col gap-2 overflow-y-auto">
            {!models && !error && <p className="p-3 text-muted-foreground text-sm">正在加载…</p>}
            {models?.length === 0 && (
              <p className="p-3 text-muted-foreground text-sm">暂无系统模型，可新建或从测试任务中发起。</p>
            )}
            <Input
              aria-label="搜索业务模型"
              placeholder="搜索系统或入口"
              value={modelQuery}
              onChange={(event) => setModelQuery(event.target.value)}
              className="mb-2"
            />
            {models
              ?.filter(
                (model) =>
                  !modelQuery || (model.name + " " + model.target).toLowerCase().includes(modelQuery.toLowerCase()),
              )
              .map((m) => (
                <button
                  type="button"
                  key={String(m.task_id)}
                  onClick={() => setSelected(String(m.task_id))}
                  className={`min-w-0 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 ${selected === String(m.task_id) ? "border-primary bg-muted/50" : "border-border"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{m.name}</span>
                    <Badge variant={m.status === "failed" || m.status === "timeout" ? "destructive" : "secondary"}>
                      {modelStatus(m)}
                    </Badge>
                  </div>
                  <p className="mt-1 break-all text-muted-foreground text-xs">{m.target}</p>
                  <div className="mt-2 flex flex-wrap gap-2 text-muted-foreground text-xs">
                    <span>{m.path_count ?? 0} 路径</span>
                    <span>{m.entity_count ?? 0} 实体</span>
                  </div>
                  <p className="mt-2 text-muted-foreground text-xs">更新于 {stamp(m.updated_at)}</p>
                </button>
              ))}
          </SurfaceBody>
        </RecordSurface>
        <div className="min-w-0">
          {detailError && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>{detailError}</AlertDescription>
            </Alert>
          )}
          {!detail && selected && !detailError && (
            <RecordSurface>
              <SurfaceBody className="py-12 text-center text-muted-foreground">正在读取建模结果…</SurfaceBody>
            </RecordSurface>
          )}
          {!selected && (
            <RecordSurface>
              <SurfaceBody className="py-16 text-center text-muted-foreground">
                选择一个系统，查看业务结构与入口。
              </SurfaceBody>
            </RecordSurface>
          )}
          {detail && (
            <RecordSurface className="min-w-0">
              <SurfaceHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <SurfaceTitle className="break-words">{detail.name}</SurfaceTitle>
                    <p className="mt-2 break-all text-muted-foreground text-sm">{detail.target}</p>
                  </div>
                  <Badge variant="secondary">{modelStatus(detail)}</Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  {detail.status === "created" && (
                    <Button size="sm" disabled={busy} onClick={() => void control("run")}>
                      运行
                    </Button>
                  )}
                  {detail.status === "running" && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void control("pause")}>
                      暂停
                    </Button>
                  )}
                  {detail.status === "paused" && (
                    <Button size="sm" disabled={busy} onClick={() => void control("resume")}>
                      继续
                    </Button>
                  )}
                  {["created", "running", "paused"].includes(detail.status) && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void control("stop")}>
                      停止
                    </Button>
                  )}
                  {["done", "failed", "timeout"].includes(detail.status) && (
                    <Button size="sm" disabled={busy} onClick={() => void control("retry")}>
                      增量建模
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => void download("json")}>
                    <DownloadIcon />
                    JSON
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void download("yaml")}>
                    <DownloadIcon />
                    YAML
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/function/tasks/detail?id=${detail.task_id}&tab=sessions`}>
                      执行过程
                      <ArrowUpRightIcon />
                    </Link>
                  </Button>
                </div>
                {(detail.linked_tasks ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-2 text-sm">
                    关联测试：
                    {detail.linked_tasks?.map((t) => (
                      <Link
                        className="text-primary underline underline-offset-4"
                        key={String(t.task_id ?? t.id)}
                        href={`/function/tasks/detail?id=${t.task_id ?? t.id}&tab=modeling`}
                      >
                        {t.name} {t.version_id ? `· 使用版本 #${t.version_id}` : "· 等待结果"}
                      </Link>
                    ))}
                  </div>
                )}
              </SurfaceHeader>
              <SurfaceBody className="min-w-0">
                {detail.status !== "done" && (
                  <Alert className="mb-4">
                    <AlertDescription>
                      {detail.status === "failed" || detail.status === "timeout"
                        ? `本次未完成，已提交的草稿保留。${detail.stopped_reason}`
                        : "当前显示建模草稿；本次运行成功交付后，结果才会提供给依赖它的测试任务。"}
                    </AlertDescription>
                  </Alert>
                )}
                <Tabs value={tab} onValueChange={setTab} className="min-w-0">
                  <TabsList className="mb-4 flex h-auto flex-wrap">
                    <TabsTrigger value="overview">业务概览</TabsTrigger>
                    <TabsTrigger value="interfaces">接口目录</TabsTrigger>
                    <TabsTrigger value="entities">业务实体 {entities.length}</TabsTrigger>
                    <TabsTrigger value="coverage">覆盖与历史</TabsTrigger>
                    <TabsTrigger value="events">时间线</TabsTrigger>
                    <TabsTrigger value="document">原始文档</TabsTrigger>
                  </TabsList>
                  <TabsContent value="overview" className="space-y-4">
                    <div className="model-business-summary">
                      <span>{endpoints.length} 个已识别接口</span>
                      <span>{entities.length} 个业务实体</span>
                      <span>身份：{detail.auth_context || "未指定"}</span>
                    </div>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {String(
                        (document.info as Record<string, unknown> | undefined)?.description ||
                          "当前展示已提交的业务结构，识别数量不代表全部业务已覆盖。",
                      )}
                    </p>
                    {entities.length > 0 ? (
                      <div className="grid gap-3">
                        {entities.map((entity) => (
                          <div key={entity.name} className="model-entity-summary">
                            <strong>{entity.name}</strong>
                            <p>{entity.description}</p>
                            {entity.relations?.map((relation) => (
                              <span key={relation.target + ":" + relation.kind}>
                                {entity.name} → {relation.target}
                                {relation.description ? " · " + relation.description : ""}
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="settings-context">尚未整理业务实体，可在接口页查看已有入口。</p>
                    )}
                    <SettingsDisclosure title="建模记录与版本">
                      {" "}
                      <div className="flex flex-wrap gap-2 text-muted-foreground text-xs">
                        <span>环境：{detail.environment}</span>
                        <span>身份：{detail.auth_context || "未指定"}</span>
                        <span>提交 {detail.submissions} 次</span>
                        <span>基准版本：{detail.base_version_id ? `#${detail.base_version_id}` : "无"}</span>
                      </div>
                    </SettingsDisclosure>
                  </TabsContent>
                  <TabsContent value="interfaces">
                    <BusinessInterfaces taskId={taskId} modelId={String(detail.task_id)} />
                  </TabsContent>
                  <TabsContent value="entities" className="space-y-3">
                    {!entities.length && (
                      <p className="py-8 text-center text-muted-foreground text-sm">尚未整理业务实体。</p>
                    )}
                    {entities.map((e) => (
                      <div key={e.name} className="rounded-lg border p-4">
                        <h3 className="font-medium">{e.name}</h3>
                        <p className="mt-1 text-muted-foreground text-sm">{e.description}</p>
                        {e.fields?.map((f) => (
                          <p key={f.name} className="mt-2 break-words text-sm">
                            <code>{f.name}</code>{" "}
                            <span className="text-muted-foreground">
                              {f.type} {f.description}
                            </span>
                          </p>
                        ))}
                        {e.relations?.map((r) => (
                          <p key={`${r.target}-${r.kind ?? ""}-${r.description ?? ""}`} className="mt-2 text-sm">
                            → {r.target} · {r.kind} {r.description}
                          </p>
                        ))}
                      </div>
                    ))}
                  </TabsContent>
                  <TabsContent value="coverage" className="space-y-4">
                    <div className="whitespace-pre-wrap break-words rounded-lg bg-muted p-4 text-sm">
                      {shown?.summary || "Agent 完成交付时会说明覆盖范围、未覆盖模块及推断内容。"}
                    </div>
                    <Label htmlFor={`model-history-${taskId ?? "all"}`}>查看历史版本</Label>
                    <select
                      id={`model-history-${taskId ?? "all"}`}
                      className="w-full rounded-md border bg-background p-2 text-sm"
                      disabled={busy}
                      value={version ? String(version.id) : ""}
                      onChange={(e) => void readVersion(e.target.value)}
                    >
                      <option value="">当前建模草稿</option>
                      {detail.versions.map((v) => (
                        <option key={String(v.id)} value={String(v.id)}>
                          版本 #{v.id} · {v.path_count} 路径 / {v.operation_count} 操作 · {stamp(v.created_at)}
                        </option>
                      ))}
                    </select>
                  </TabsContent>
                  <TabsContent value="events" className="space-y-3">
                    {detail.events.map((e) => (
                      <div key={String(e.seq)} className="rounded-lg border p-3">
                        <div className="flex flex-wrap justify-between gap-2 text-sm">
                          <span>{eventLabels[e.event_type] ?? e.event_type}</span>
                          <span className="text-muted-foreground text-xs">{stamp(e.created_at)}</span>
                        </div>
                        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-muted-foreground text-xs">
                          {JSON.stringify(e.payload, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </TabsContent>
                  <TabsContent value="document">
                    <pre className="max-h-[40rem] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-4 text-xs">
                      {JSON.stringify(document, null, 2)}
                    </pre>
                  </TabsContent>
                </Tabs>
              </SurfaceBody>
            </RecordSurface>
          )}
        </div>
      </div>
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>新建业务建模</DialogTitle>
            <DialogDescription className="sr-only">操作与参数说明</DialogDescription>
            <HelpButton topic="modeling" />
          </DialogHeader>
          <form onSubmit={(event) => void create(event)} className="grid min-w-0 gap-4 [&>div]:min-w-0">
            {!sourceTask ? (
              <FreescopeFields
                enabled={freescope}
                options={freescopeOptions}
                onEnabled={setFreescope}
                onOptions={setFreescopeOptions}
              />
            ) : (
              <p className="text-muted-foreground text-xs">运行模式与预算继承所选测试任务。</p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="model-target">目标系统地址</Label>
              <Input
                id="model-target"
                required
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="https://example.com/admin"
                maxLength={2048}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="model-name">系统名称</Label>
              <Input
                id="model-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：商城管理后台"
                maxLength={120}
              />
            </div>
            {!taskId && (
              <div className="grid gap-2">
                <Label htmlFor="model-source">关联测试任务（可选）</Label>
                <select
                  id="model-source"
                  className="w-full min-w-0 max-w-full rounded-md border bg-background p-2 text-sm"
                  value={sourceTask}
                  onChange={(e) => setSourceTask(e.target.value)}
                >
                  <option value="">独立建模</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      #{t.id} {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="model-env">环境</Label>
                <Input
                  id="model-env"
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                  placeholder="default"
                  maxLength={100}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="model-auth">身份标签</Label>
                <Input
                  id="model-auth"
                  value={auth}
                  onChange={(e) => setAuth(e.target.value)}
                  placeholder="匿名 / 普通用户 / 管理员"
                  maxLength={200}
                />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">身份标签用于区分模型，请勿填写 Cookie、Token 或口令。</p>
            <div className="grid gap-2">
              <Label htmlFor="model-reason">建模说明</Label>
              <Textarea
                id="model-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="需要覆盖哪些模块、已有材料、发现此系统的依据或本次需要补齐的内容"
                maxLength={8000}
              />
            </div>
            <Button type="submit" disabled={creating || !target.trim()}>
              {creating ? <Loader2Icon className="animate-spin" /> : <PlusIcon />}创建建模任务
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
