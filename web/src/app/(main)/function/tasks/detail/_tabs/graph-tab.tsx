"use client";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";


import * as React from "react";
import { useTaskSectionActive } from "@/components/team-workspace/task-section";
import { RecordSurface, SurfaceBody } from "@/components/workbench-layout";
import { ExplorationGraph } from "@/components/exploration-graph";
import { http } from "@/lib/api";
import { TaskPanelBoundary } from "@/components/team-workspace/task-panel-boundary";
import { graphPollInterval, graphRenderSignature } from "@/lib/exploration-runtime";
import type { Edge, TaskNode } from "@/lib/types";

export function GraphTab({
  taskId,
  initialNodeId,
  focusedNodeId,
  onNodeSelect,
  fitInitialView,
  initialZoom,
  focusRequestKey,
}: {
  taskId: string;
  initialNodeId?: string;
  focusedNodeId?: string;
  onNodeSelect?: (node: TaskNode, sourceIntent?: string) => void;
  fitInitialView?: boolean;
  initialZoom?: number;
  focusRequestKey?: number;
}) {
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
  const active = useTaskSectionActive();
  const [nodes, setNodes] = React.useState<TaskNode[]>([]),
    [edges, setEdges] = React.useState<Edge[]>([]);
  const [loaded, setLoaded] = React.useState(false),
    [error, setError] = React.useState("");
  const [owner, setOwner] = React.useState(taskId);
  const retry = React.useRef<() => void>(() => {});
  const previous = React.useRef<{ taskId: string; signature: string; nodes: TaskNode[]; lastWorkAt: number }>({ taskId, signature: "", nodes: [], lastWorkAt: 0 });
  React.useEffect(() => {
    previous.current = { taskId, signature: "", nodes: [], lastWorkAt: 0 };
    setOwner(taskId);
    setNodes([]);
    setEdges([]);
    setLoaded(false);
    setError("");
  }, [taskId]);
  React.useEffect(() => {
    if (!active) return;
    let cancelled = false, pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const state = previous.current;
    const schedule = () => {
      clearTimeout(timer);
      if (cancelled || document.visibilityState !== "visible") return;
      timer = setTimeout(() => void load(), graphPollInterval(state.nodes, true, state.lastWorkAt > 0 && Date.now() - state.lastWorkAt < 12000));
    };
    const load = async () => {
      if (cancelled || pending || document.visibilityState !== "visible") return;
      pending = true;
      controller = new AbortController();
      try {
        const graph = await http<{ nodes: TaskNode[]; edges: Edge[] }>(`/exploration/graph?task=${encodeURIComponent(taskId)}&view=summary`, { signal: controller.signal });
        if (cancelled || controller.signal.aborted || previous.current !== state) return;
        const next = graph.nodes ?? [], links = graph.edges ?? [], signature = graphRenderSignature(next, links);
        if (next.some(node => !node.inherited && node.type === "intent" && node.state === "running")) state.lastWorkAt = Date.now();
        state.nodes = next;
        if (signature !== state.signature) {
          state.signature = signature;
          setNodes(next);
          setEdges(links);
        }
        setError("");
        setLoaded(true);
      } catch (failure) {
        if (!cancelled && !controller?.signal.aborted) {
          setError(failure instanceof Error ? failure.message : tr("图数据更新失败"));
          setLoaded(true);
        }
      } finally {
        pending = false;
        schedule();
      }
    };
    const refresh = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") controller?.abort();
      else void load();
    };
    retry.current = refresh;
    document.addEventListener("visibilitychange", refresh);
    void load();
    return () => {
      cancelled = true;
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      retry.current = () => {};
    };
  }, [taskId, active]);
  return (
    <RecordSurface className="task-path-panel h-full min-h-0">
      <SurfaceBody className="flex h-full min-h-0 flex-col p-0">
        {owner === taskId && error && (
          <div className="path-sync-notice" role="status">
            <span>{nodes.length ? tr("图数据更新失败，已保留上次结果。") : tr("图数据加载失败，请重试。")}</span>
            <button type="button" onClick={() => retry.current()} title={error}>
              {tr("重试")}</button>
          </div>
        )}
        <TaskPanelBoundary key={taskId} message={tr("图数据加载失败，请重试。")}>
        <ExplorationGraph
          key={taskId}
          taskId={taskId}
          initialNodeId={initialNodeId}
          focusedNodeId={focusedNodeId}
          onNodeSelect={onNodeSelect}
          fitInitialView={fitInitialView}
          initialZoom={initialZoom}
          focusRequestKey={focusRequestKey}
          nodes={owner === taskId ? nodes : []}
          edges={owner === taskId ? edges : []}
          className="h-full min-h-[28rem]"
          emptyHint={owner === taskId && loaded ? "暂无探索数据" : "加载中…"}
        />
        </TaskPanelBoundary>
      </SurfaceBody>
    </RecordSurface>
  );
}
