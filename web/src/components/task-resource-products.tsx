"use client";
import * as React from "react";
import { SettingsDisclosure } from "./settings-controls";
import { FolderOpenIcon, RefreshCwIcon, Trash2Icon, HardDriveIcon, ListIcon } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type {
  TaskResourceList,
  TaskResourceUsage,
  TaskResourceCategory,
  TaskResourceItem,
  TaskResourcePlan,
  TaskResourceHistory,
} from "@/lib/types";
import { workspaceSize } from "./workspace-products";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Checkbox } from "./ui/checkbox";
import { Badge } from "./ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "./ui/table";
import { RecordSurface, SurfaceBody } from "./workbench-layout";

const names: Record<TaskResourceCategory, string> = {
  files: "任务文件",
  traffic: "请求与响应",
  recordings: "模型原始记录",
  sessions: "会话检查点",
  history: "流式过程记录",
  artifacts: "工具结果归档",
  runtime: "浏览器临时文件",
};
const effects: Record<TaskResourceCategory, string> = {
  files: "保留报告、证据和上传附件",
  traffic: "删除后无法查看或重放所选原始流量",
  recordings: "保留调用统计，原始请求和响应不再可看",
  sessions: "清理后不能从原会话检查点续跑",
  history: "清理流式增量，保留最终消息与任务事件",
  artifacts: "原始工具结果将不可读取",
  runtime: "清理已结束浏览器的临时数据",
};
const statuses: Record<string, string> = {
  created: "待启动",
  running: "运行中",
  paused: "已暂停",
  done: "已完成",
  failed: "已失败",
  timeout: "已超时",
  cancelled: "已取消",
  stopped: "已停止",
};
export function TaskResourceProducts({ onBrowse, revision }: { onBrowse: (path: string) => void; revision: number }) {
  const [data, setData] = React.useState<TaskResourceList | null>(null),
    [loading, setLoading] = React.useState(false),
    [error, setError] = React.useState(""),
    [search, setSearch] = React.useState(""),
    [ended, setEnded] = React.useState(false);
  const [detail, setDetail] = React.useState<(TaskResourceUsage & { items: TaskResourceItem[] }) | null>(null),
    [mode, setMode] = React.useState<"detail" | "clean">("detail"),
    [categories, setCategories] = React.useState<TaskResourceCategory[]>(["files", "runtime"]),
    [plan, setPlan] = React.useState<TaskResourcePlan | null>(null),
    [busy, setBusy] = React.useState(false),
    [history, setHistory] = React.useState<TaskResourceHistory[] | null>(null),
    [itemSearch, setItemSearch] = React.useState("");
  const serial = React.useRef(0);
  const load = React.useCallback(async () => {
    const n = ++serial.current;
    setLoading(true);
    setError("");
    try {
      const result = await api.workspaceResources();
      if (serial.current === n) setData(result);
    } catch (e) {
      if (serial.current === n) setError((e as Error).message);
    } finally {
      if (serial.current === n) setLoading(false);
    }
  }, []);
  React.useEffect(() => {
    void load();
    return () => {
      serial.current++;
    };
  }, [load, revision]);
  const open = async (id: number, action: "detail" | "clean") => {
    setBusy(true);
    try {
      setDetail(await api.workspaceResourceDetail(id));
      setMode(action);
      setPlan(null);
      setCategories(["files", "runtime"]);
      setItemSearch("");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const preview = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      setPlan(await api.workspaceResourcePreview(detail.task_id, categories));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const clean = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const result = await api.workspaceResourceCleanup(plan.token);
      toast[result.failed.length ? "warning" : "success"](
        "已删除 " +
          result.removed_files +
          " 个文件，释放 " +
          workspaceSize(result.released_file_bytes) +
          (result.failed.length ? "，部分文件需重试" : ""),
      );
      setDetail(null);
      setPlan(null);
      void load();
    } catch (e) {
      toast.error((e as Error).message);
      setPlan(null);
      void load();
    } finally {
      setBusy(false);
    }
  };
  const rows = (data?.tasks ?? []).filter(
    (t) =>
      (!search ||
        t.name.toLowerCase().includes(search.toLowerCase()) ||
        String(t.task_id).includes(search.replace(/^#/, ""))) &&
      (!ended || ["done", "failed", "timeout", "cancelled", "stopped"].includes(t.status)),
  );
  const items = (plan?.items ?? detail?.items ?? [])
    .filter((i) => !itemSearch || (i.path || i.key).toLowerCase().includes(itemSearch.toLowerCase()))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 500);
  const total = data?.associated_bytes ?? 0,
    reclaim = (data?.tasks ?? []).reduce(
      (a, t) => a + (t.cleanable ? t.categories.reduce((s, c) => s + c.reclaimable_bytes, 0) : 0),
      0,
    );
  return (
    <>
      <RecordSurface>
        <SurfaceBody className="flex flex-wrap items-center gap-x-10 gap-y-4 py-4">
          {[
            ["任务占用空间", workspaceSize(total)],
            ["可释放文件空间", workspaceSize(reclaim)],
            ["任务数", String(data?.tasks.length ?? "—")],
          ].map(([label, value]) => (
            <div key={label}>
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{data ? value : "—"}</div>
            </div>
          ))}
          <div className="ml-auto flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  setHistory((await api.workspaceResourceHistory()).items);
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              清理记录
            </Button>
            <Button size="sm" variant="outline" disabled={loading} onClick={load}>
              <RefreshCwIcon className={loading ? "animate-spin" : ""} />
              {loading ? "统计中…" : "刷新"}
            </Button>
          </div>
        </SurfaceBody>
      </RecordSurface>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="搜索任务名称或编号"
          aria-label="搜索任务资源"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={ended} onCheckedChange={(v) => setEnded(!!v)} />
          仅已结束
        </label>
      </div>
      <SettingsDisclosure title="统计口径与共享资源">
        {" "}
        <p className="text-xs text-muted-foreground">
          覆盖任务文件、流量、模型记录、会话和归档。数据库内容为估算，清理后优先供数据库复用。共享资源不计入可释放空间。
        </p>
        {data?.shared && (
          <p className="text-xs text-muted-foreground">
            共享数据库文件 {workspaceSize(data.shared.postgres_bytes)} · 共享及未归属文件{" "}
            {workspaceSize(data.shared.unattributed_file_bytes)} · 共享流量库文件{" "}
            {workspaceSize(data.shared.index_bytes)} · 未归属流量 {data.shared.unassigned_exchanges} 条
            {data.scanned_at ? " · 更新于 " + new Date(data.scanned_at).toLocaleTimeString("zh-CN") : ""}
          </p>
        )}
      </SettingsDisclosure>
      {(error || !!data?.errors.length) && (
        <div role="alert" className="text-sm text-destructive">
          {error || "部分任务统计失败：" + data?.errors.map((x) => "#" + x.task_id + " " + x.error).join("；")}
        </div>
      )}
      <RecordSurface>
        <SurfaceBody className="overflow-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>任务</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-right">占用空间</TableHead>
                <TableHead className="text-right">预计释放文件</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                    {loading ? "正在汇总资源…" : "暂无任务"}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((t) => (
                <TableRow key={t.task_id}>
                  <TableCell>
                    <div className="max-w-sm truncate">{t.name}</div>
                    <span className="text-xs text-muted-foreground">
                      #{t.task_id}
                      {t.linked_tasks.length ? " · 含关联建模资源" : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{statuses[t.status] ?? t.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs">{workspaceSize(t.associated_bytes)}</TableCell>
                  <TableCell className="text-right font-mono text-xs">
                    {workspaceSize(t.cleanable ? t.categories.reduce((a, c) => a + c.reclaimable_bytes, 0) : 0)}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => onBrowse(t.path)}>
                        <FolderOpenIcon />
                        文件
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => open(t.task_id, "detail")}>
                        <ListIcon />
                        明细
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!t.cleanable || busy}
                        title={t.blocked_reason}
                        onClick={() => open(t.task_id, "clean")}
                      >
                        <Trash2Icon />
                        清理
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SurfaceBody>
      </RecordSurface>
      <Dialog
        open={!!detail}
        onOpenChange={(v) => {
          if (!v && !busy) {
            setDetail(null);
            setPlan(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {mode === "clean" ? "清理任务资源" : "资源明细"} · #{detail?.task_id}
            </DialogTitle>
            <DialogDescription>
              {detail?.name}。报告、发现与上传附件保留；共享和引用中的资源受到保护。
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2">
            {detail?.categories.map((c) => (
              <label key={c.category} className="flex gap-3 rounded-lg border px-3 py-3 text-sm">
                {mode === "clean" ? (
                  <Checkbox
                    disabled={busy || !!plan}
                    checked={categories.includes(c.category)}
                    onCheckedChange={(v) =>
                      setCategories((a) => (v ? [...a, c.category] : a.filter((x) => x !== c.category)))
                    }
                  />
                ) : (
                  <HardDriveIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-3">
                    <span>{names[c.category]}</span>
                    <span className="font-mono text-xs">{workspaceSize(c.bytes)}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{effects[c.category]}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    文件可释放 {workspaceSize(c.reclaimable_bytes)} · 数据库可复用约{" "}
                    {workspaceSize(c.database_reusable_bytes)}
                  </p>
                </div>
              </label>
            ))}
          </div>
          {detail?.linked_tasks.length ? (
            <p className="text-xs text-muted-foreground">
              关联建模：
              {detail.linked_tasks
                .map((t) => "#" + t.id + " " + (Number(t.refs) > 1 ? "多任务共享，保留" : "计入当前任务"))
                .join("；")}
            </p>
          ) : null}
          {plan && (
            <div className="rounded-lg border p-3 text-sm">
              预计释放文件 {workspaceSize(plan.file_bytes)}，数据库可复用约{" "}
              {workspaceSize(plan.database_reusable_bytes)}；{plan.protected_count} 项受保护。此操作不能撤销。
            </div>
          )}
          <Input
            placeholder="搜索资源路径"
            aria-label="搜索资源路径"
            value={itemSearch}
            onChange={(e) => setItemSearch(e.target.value)}
          />
          <div className="max-h-56 overflow-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>资源</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead className="text-right">大小</TableHead>
                  <TableHead>处理</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((i) => (
                  <TableRow key={i.key}>
                    <TableCell className="max-w-md break-all font-mono text-xs">{i.path || i.key}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{names[i.category]}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{workspaceSize(i.bytes)}</TableCell>
                    <TableCell className="text-xs">
                      {i.protected_reason || (mode === "clean" && plan ? "清理" : "可清理")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">按资源大小排序，最多显示 500 项；预览和执行覆盖完整清单。</p>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (plan) setPlan(null);
                else setDetail(null);
              }}
            >
              {plan ? "返回选择" : "关闭"}
            </Button>
            {mode === "clean" &&
              (plan ? (
                <Button variant="destructive" disabled={busy} onClick={clean}>
                  {busy ? "清理中…" : "确认清理"}
                </Button>
              ) : (
                <Button disabled={busy || !categories.length || !detail?.cleanable} onClick={preview}>
                  {busy ? "预览中…" : "预览清理"}
                </Button>
              ))}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={history !== null}
        onOpenChange={(v) => {
          if (!v) setHistory(null);
        }}
      >
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>资源清理记录</DialogTitle>
            <DialogDescription>查看清理范围、结果与失败项；未释放的文件可重新预览清理。</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>任务 / 时间</TableHead>
                  <TableHead>范围</TableHead>
                  <TableHead>结果</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!history?.length && (
                  <TableRow>
                    <TableCell colSpan={3}>暂无记录</TableCell>
                  </TableRow>
                )}
                {history?.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell className="text-xs">
                      #{h.task_id}
                      <div>{new Date(h.requested_at).toLocaleString("zh-CN")}</div>
                    </TableCell>
                    <TableCell className="text-xs">{h.categories.map((x) => names[x]).join("、")}</TableCell>
                    <TableCell className="text-xs">
                      {(
                        {
                          completed: "已完成",
                          partial: "部分完成",
                          interrupted: "已中断",
                          running: "清理中",
                        } as Record<string, string>
                      )[h.state] ?? h.state}
                      {h.result && (
                        <div>
                          文件释放 {workspaceSize(h.result.released_file_bytes)} · 数据库可复用约{" "}
                          {workspaceSize(h.result.database_reusable_bytes)}
                        </div>
                      )}
                      {h.error && <div className="text-destructive">{h.error}</div>}
                      {h.result?.failed.map((f) => (
                        <div key={f.key} className="max-w-md break-all text-destructive">
                          {f.key}：{f.error}
                        </div>
                      ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
