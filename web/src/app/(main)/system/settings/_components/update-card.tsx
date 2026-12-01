"use client";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";


import * as React from "react";

import {
  DownloadIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  RotateCcwIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SettingsSection, SettingsRow } from "@/components/settings-layout";
import { Progress } from "@/components/ui/progress";
import { api, sseUrl } from "@/lib/api";
import type { UpdateCheck, UpdateProgress } from "@/lib/types";

/** 等待新版本上线的最长时间。一次升级要经过三次进程启动（暂存 → 换装 → 新版），
 *  每次都是秒级，三分钟足够覆盖慢磁盘和 Docker 容器重建。 */
const RESTART_TIMEOUT_MS = 180_000;

function humanSize(n?: number): string {
  if (!n || n <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function UpdateCard() {
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
  const [info, setInfo] = React.useState<UpdateCheck | null>(null);
  const [checking, setChecking] = React.useState(true);
  const [progress, setProgress] = React.useState<UpdateProgress | null>(null);
  // 与 progress 分开：暂存完成后进程就没了，SSE 会断，此时要切到轮询 /api/health。
  const [restarting, setRestarting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  // quiet 同时决定要不要绕过后端缓存：进页面时的自动检查用缓存（顶栏刚查过），
  // 用户手动点「检查更新」则强制回源，否则刚发布的版本要等缓存过期才看得到。
  const check = React.useCallback((quiet = false) => {
    setChecking(true);
    api
      .checkUpdate(!quiet)
      .then((r) => {
        setInfo(r);
        if (!quiet) {
          if (r.error) toast.error(tr("检查更新失败：") + r.error);
          else if (r.has_update) toast.success(tr("发现新版本 {{v0}}", {v0: r.latest}));
          else if (r.comparable) toast.success(tr("当前已是最新版本"));
        }
      })
      .catch((e) => {
        if (!quiet) toast.error(tr("检查更新失败：") + (e as Error).message);
      })
      .finally(() => setChecking(false));
  }, []);

  React.useEffect(() => {
    check(true);
  }, [check]);

  // 轮询 /api/health 直到版本号变化。
  //
  // 判据必须是"版本变了"而不是"能连上了"：换装过程中旧版本会短暂地重新起来一次
  // ，只看连通性会误判成功。
  const waitForNewVersion = React.useCallback(async (fromVersion: string) => {
    setRestarting(true);
    const deadline = Date.now() + RESTART_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await sleep(2000);
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (r.ok) {
          const j = (await r.json()) as { version?: string };
          if (j.version && j.version !== fromVersion) {
            toast.success(tr("已更新到 {{v0}}，正在重新加载页面", {v0: j.version}));
            await sleep(800);
            window.location.reload();
            return;
          }
        }
      } catch {
        // 重启窗口内连不上是预期的，继续轮询。
      }
    }
    setRestarting(false);
    toast.error(tr("等待 Gatyusha 服务重启超时，请检查服务日志和宿主进程管理器状态。"));
  }, []);

  // 订阅更新进度。SSE 不走 Next 的 /api 重写（那层会缓冲，事件推不出来）。
  const openStream = React.useCallback(
    (fromVersion: string) => {
      const es = new EventSource(sseUrl("/api/update/stream"));
      es.onmessage = (ev) => {
        let p: UpdateProgress;
        try {
          p = JSON.parse(ev.data) as UpdateProgress;
        } catch {
          return;
        }
        setProgress(p);
        if (p.phase === "failed") {
          es.close();
          setBusy(false);
          toast.error(tr("更新失败：") + (p.error || p.message));
          return;
        }
        if (p.phase === "staged") {
          es.close();
          void waitForNewVersion(fromVersion);
        }
      };
      es.onerror = () => {
        // 进程退出时 SSE 必然断开。如果已经进入等待重启，这属于正常现象，
        // 交给 /api/health 轮询继续判定即可。
        es.close();
      };
      return es;
    },
    [waitForNewVersion],
  );

  const doUpdate = () => {
    if (!info) return;
    const from = info.current;
    const ok = window.confirm(
      `确定更新到 ${info.latest}？\n\n` +
        tr("更新会重启程序，正在运行的任务会被中断。\n") +
        (info.mode === "docker"
          ? tr("\n注意：容器内更新只替换程序本身，不会更新镜像里的 playwright / nmap 等工具链；") +
            tr("若新版本依赖新工具，请改用 docker compose pull。")
          : ""),
    );
    if (!ok) return;

    setBusy(true);
    setProgress({ phase: "downloading", percent: 0, message: tr("准备中…") });
    const es = openStream(from);
    api.applyUpdate().catch((e) => {
      es.close();
      setBusy(false);
      setProgress(null);
      toast.error(tr("启动更新失败：") + (e as Error).message);
    });
  };

  const doRollback = () => {
    if (!info) return;
    if (
      !window.confirm(
        tr("回滚到上一版本？\n\n程序会重启，正在运行的任务会被中断。\n注意：数据库结构不会回退，旧版本可能无法识别新版写入的数据。"),
      )
    )
      return;
    const from = info.current;
    setBusy(true);
    api
      .rollbackUpdate()
      .then(() => {
        toast.success(tr("已切换到上一版本，正在重启…"));
        void waitForNewVersion(from);
      })
      .catch((e) => {
        setBusy(false);
        toast.error(tr("回滚失败：") + (e as Error).message);
      });
  };

  const phase = progress?.phase;
  const showProgress = busy || restarting;
  // 只有下载阶段拿得到真实百分比（按 Content-Length 算）。校验/解压/等待重启都是
  // 时长不可知的阶段，进度条填满并加个脉冲动画表示"在忙但说不准还要多久"。
  const downloading = !restarting && phase === "downloading";
  const pct = downloading ? Math.max(progress?.percent ?? 0, 0) : 100;

  return (
    <SettingsSection title={tr("版本与更新")}>
      <SettingsRow title={tr("当前版本")} description={tr("更新与回滚会重启服务、中断运行中的任务。")}>
        <span className="font-mono text-sm">{info?.current ?? "…"}</span>
        {info?.latest && <Badge variant="outline">{tr("最新")}{" "}{info.latest}</Badge>}
        <Button variant="outline" size="sm" onClick={() => check(false)} disabled={checking || busy || restarting}>
          <RefreshCwIcon className={checking ? "size-4 animate-spin" : "size-4"} />{tr("检查更新")}</Button>
      </SettingsRow>
      <div className="settings-update-details">
        {info?.boot_notice && <p role="status" className="text-muted-foreground text-sm">{info.boot_notice}</p>}
        {info?.error && <p role="alert" className="text-destructive text-sm">{tr("检查失败：")}{info.error}</p>}
        {info && !info.comparable && info.reason && <p className="text-muted-foreground text-sm">{info.reason}</p>}
        {info?.has_update && info.asset_available === false && <p role="alert" className="text-destructive text-sm">{tr("未提供")}{" "}{info.os}/{info.arch} {" "}{tr("的发布包，无法自动更新。")}</p>}
        {info && !info.has_update && info.comparable && !info.error && <p className="text-muted-foreground text-sm">{tr("当前已是最新版本。")}</p>}
        {info?.has_update && info.asset_available !== false && <p className="text-muted-foreground text-sm">{tr("发布包")}{" "}{info.asset}{info.size ? ` · ${humanSize(info.size)}` : ""}</p>}
        {info?.mode === "docker" && info.has_update && null}
        {showProgress && <div className="space-y-2"><Progress value={pct} className={downloading ? undefined : "animate-pulse"} /><p className="text-muted-foreground text-sm">{restarting ? tr("正在重启…") : progress?.message}</p></div>}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={doUpdate} disabled={busy || restarting || !info?.has_update || info?.asset_available === false}>
            <DownloadIcon className="size-4" />{info?.has_update ? tr("更新到 {{v0}}", {v0: info.latest}) : tr("立即更新")}
          </Button>
          {info?.has_backup && <Button variant="outline" size="sm" onClick={doRollback} disabled={busy || restarting}><RotateCcwIcon className="size-4" />{tr("回滚")}</Button>}
          {info?.html_url && <a href={info.html_url} target="_blank" rel="noreferrer" className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:text-foreground">{tr("更新日志")}<ExternalLinkIcon className="size-3" /></a>}
        </div>
      </div>
    </SettingsSection>
  );
}
