"use client";
import * as React from "react";
import AssetsPage from "@/components/global-asset-directory";
import { AssetsTab } from "@/app/(main)/function/tasks/detail/_tabs/assets-tab";
import { BusinessModelingPanel } from "@/components/business-modeling-panel";
import { AssetFingerprints } from "@/components/asset-fingerprints";
import { SettingsDisclosure } from "@/components/settings-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { http } from "@/lib/api";
import type { Asset } from "@/lib/types";
type Entry = {
  method: string;
  url: string;
  observations: Asset[];
  models: {
    system_name: string;
    auth_context: string;
    operation: Record<string, unknown>;
    modeling_task_id: number;
    status: string;
  }[];
};
export function BusinessInterfaces({ taskId, modelId }: { taskId?: string; modelId?: string }) {
  const [data, setData] = React.useState<{ items: Entry[]; total: number }>({ items: [], total: 0 }),
    [page, setPage] = React.useState(1),
    [query, setQuery] = React.useState(""),
    [error, setError] = React.useState(""),
    [chosen, setChosen] = React.useState<Entry | null>(null),
    [loading, setLoading] = React.useState(false);
  React.useEffect(() => {
    setPage(1);
    setChosen(null);
  }, [taskId, modelId, query]);
  React.useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      const q = new URLSearchParams({ q: query, page: String(page) });
      if (taskId) q.set("task_id", taskId);
      if (modelId) q.set("model_id", modelId);
      http<{ items: Entry[]; total: number }>("/business-assets/interfaces?" + q, { signal: ctl.signal })
        .then((d) => {
          if (!ctl.signal.aborted) {
            setData(d);
            setError("");
          }
        })
        .catch((e) => {
          if (!ctl.signal.aborted) setError(String(e.message));
        })
        .finally(() => {
          if (!ctl.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [taskId, modelId, page, query]);
  return (
    <section className="business-interfaces">
      <div className="business-catalog-toolbar">
        <Input
          aria-label="搜索业务接口"
          placeholder="搜索接口、业务说明或系统"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span>{data.total} 个接口</span>
        {chosen && (
          <Button variant="ghost" size="sm" onClick={() => setChosen(null)}>
            返回目录
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!chosen ? (
        <>
          <div className="overflow-auto">
            <table className="business-catalog-table">
              <thead>
                <tr>
                  <th>接口与业务</th>
                  <th>识别依据</th>
                  <th>关联身份</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((e) => (
                  <tr key={e.method + " " + e.url}>
                    <td>
                      <button type="button" onClick={() => setChosen(e)}>
                        <span className="text-xs text-primary mr-2">{e.method || "未知方法"}</span>
                        {e.url}
                      </button>
                      <small>
                        {e.models
                          .map((m) => String(m.operation.summary || m.system_name))
                          .filter((v, i, a) => a.indexOf(v) === i)
                          .join(" · ")}
                      </small>
                    </td>
                    <td>
                      {e.observations.length ? (e.models.length ? "观测与建模已关联" : "已观测") : "建模定义 · 待观测"}
                    </td>
                    <td>
                      {[...new Set(e.models.map((m) => m.auth_context || "未指定身份"))].join(" · ") || "未指定身份"}
                    </td>
                  </tr>
                ))}
                {!data.items.length && (
                  <tr>
                    <td colSpan={3}>
                      {loading ? "正在读取接口…" : "尚无接口记录，发现的接口与建模定义将在这里归并。"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <footer className="business-catalog-toolbar">
            <span>
              {page} / {Math.max(1, Math.ceil(data.total / 50))}
            </span>
            <Button size="sm" variant="outline" disabled={page === 1 || loading} onClick={() => setPage((p) => p - 1)}>
              上一页
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page * 50 >= data.total || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
          </footer>
        </>
      ) : (
        <div className="business-interface-detail">
          <h3>
            {chosen.method} {chosen.url}
          </h3>
          {chosen.models.map((m, i) => (
            <section key={i}>
              <strong>{m.system_name}</strong>
              <p>{String(m.operation.summary || m.operation.description || "未补充业务说明")}</p>
              <small>
                {m.auth_context || "未指定身份"} · 建模 #{m.modeling_task_id} ·{" "}
                {m.status === "done" ? "已交付" : "建模草稿"}
              </small>
              <SettingsDisclosure title="业务定义与参数">
                <pre>{JSON.stringify(m.operation, null, 2)}</pre>
              </SettingsDisclosure>
            </section>
          ))}
          {chosen.observations.map((a) => (
            <section key={a.id}>
              <strong>观测 #{a.id}</strong>
              <p>
                {a.method} {a.url} · {a.status_code ?? "未记录响应状态"}
              </p>
              <p>{a.technologies?.join(" · ")}</p>
              {taskId && <AssetFingerprints taskId={Number(taskId)} assetId={a.id} />}
              <SettingsDisclosure title="观测属性与来源">
                <pre>{JSON.stringify(a, null, 2)}</pre>
              </SettingsDisclosure>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
export function BusinessAssetsWorkspace({
  taskId,
  initialId,
  initialView = "business",
}: {
  taskId?: string;
  initialId?: string;
  initialView?: string;
}) {
  const [view, setView] = React.useState(initialView);
  return (
    <div className="business-assets-workspace">
      <div className="settings-tabs" role="tablist" aria-label="业务资产视图">
        {[
          ["business", "系统与业务"],
          ["interfaces", "接口目录"],
          ["resources", "域名与主机"],
        ].map(([key, label]) => (
          <button type="button" role="tab" aria-selected={view === key} key={key} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </div>
      <div hidden={view !== "business"}>
        <BusinessModelingPanel taskId={taskId} initialId={initialId} />
      </div>
      {view === "interfaces" && <BusinessInterfaces taskId={taskId} />}
      {view === "resources" &&
        (taskId ? <AssetsTab taskId={taskId} excludeInterfaces /> : <AssetsPage embedded excludeInterfaces />)}
    </div>
  );
}
