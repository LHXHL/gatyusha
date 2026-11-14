"use client";

import { useEffect, useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { http } from "@/lib/api";

type Detail = {
  title: string;
  native_id: string;
  source_key: string;
  products: string[];
  cves: string[];
  kind: string;
  severity: string;
  description: string;
  conditions: string;
  remediation: string;
  refs: string[];
  requirements: string[];
  diagnostics: string[];
  raw: string;
  next_offset: number;
  done: boolean;
  override?: { enabled: boolean; version_range: string; notes: string };
  candidate?: { reason: string };
  provenance?: { origin?: string; license?: string };
};
export function PocDetails({
  entryId,
  taskId,
  candidateId,
}: {
  entryId: string;
  taskId?: number;
  candidateId?: number;
}) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [raw, setRaw] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [range, setRange] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const query = taskId ? `&task_id=${taskId}${candidateId ? `&candidate_id=${candidateId}` : ""}` : "";
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setRaw("");
    void http<Detail>(`/pocs/entries/${entryId}?offset=0${query}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        setRaw(d.raw);
        setEnabled(d.override?.enabled ?? true);
        setRange(d.override?.version_range ?? "");
        setNotes(d.override?.notes ?? "");
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [entryId, query]);
  if (error) return <p className="text-destructive">{error}</p>;
  if (!data) return <p>加载条目…</p>;
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="font-semibold">{data.title}</h3>
        <p className="break-all text-muted-foreground">{data.native_id}</p>
      </div>
      <p>
        {data.products.join("、") || "未指定产品"}
        {data.cves.length ? ` · ${data.cves.join("、")}` : ""} ·{" "}
        {(
          { vulnerability: "漏洞验证", technology: "技术识别", workflow: "工作流", unparsed: "解析异常" } as Record<
            string,
            string
          >
        )[data.kind] ?? data.kind}
      </p>
      <Tabs defaultValue="overview">
        <TabsList className="settings-detail-tabs">
          <TabsTrigger value="overview">概览</TabsTrigger>
          <TabsTrigger value="raw">原文</TabsTrigger>
          {!taskId && <TabsTrigger value="settings">设置</TabsTrigger>}
          <TabsTrigger value="source">来源</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4 pt-3">
          {data.candidate?.reason && (
            <div>
              <h4 className="font-medium">关联依据</h4>
              <p className="text-muted-foreground">{data.candidate.reason}</p>
            </div>
          )}
          <div>
            <h4 className="font-medium">说明</h4>
            <p className="whitespace-pre-wrap break-words">{data.description || "源未提供说明"}</p>
          </div>
          <div>
            <h4 className="font-medium">适用条件</h4>
            <p className="whitespace-pre-wrap break-words">{data.conditions || "未提供版本范围"}</p>
          </div>
          {data.remediation && (
            <div>
              <h4 className="font-medium">修复建议</h4>
              <p className="whitespace-pre-wrap break-words">{data.remediation}</p>
            </div>
          )}
          <p>
            格式 / 依赖：{data.requirements.map((v) => (v === "python-legacy" ? "Python" : v)).join("、") || "未声明"}
          </p>
          {data.kind === "unparsed" && (
            <p role="alert" className="text-destructive">
              {data.diagnostics.join("；")}
            </p>
          )}
          {data.refs.length > 0 && (
            <div>
              <h4 className="font-medium">原始参考</h4>
              <pre className="whitespace-pre-wrap break-all text-xs">{data.refs.join("\n")}</pre>
            </div>
          )}
          {taskId ? (
            <p className="text-muted-foreground">任务版本条件：{data.override?.version_range || "未指定"}</p>
          ) : null}
        </TabsContent>
        {!taskId && (
          <TabsContent value="settings" className="space-y-4 pt-3">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="启用条目" />
                <span>启用条目</span>
              </div>
              <Label htmlFor="poc-version-range">适用版本范围</Label>
              <Input
                id="poc-version-range"
                value={range}
                onChange={(e) => setRange(e.target.value)}
                placeholder=">=1.0 <2.0 或 5.x（可选）"
              />
              <Label htmlFor="poc-condition-notes">条件备注</Label>
              <Textarea id="poc-condition-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />

              <Button
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void http(`/pocs/entries/${entryId}`, {
                    method: "PATCH",
                    body: JSON.stringify({ enabled, version_range: range, notes }),
                  })
                    .then(() => toast.success("设置已保存"))
                    .catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))
                    .finally(() => setBusy(false));
                }}
              >
                保存
              </Button>
            </div>
          </TabsContent>
        )}
        <TabsContent value="raw" className="space-y-3 pt-3">
          <div>
            <h4 className="mb-2 font-medium">原始代码 / 模板</h4>
            <pre className="max-h-[32rem] overflow-auto rounded border bg-muted p-3 text-xs">{raw}</pre>
          </div>
          {!data.done && (
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => {
                setBusy(true);
                void http<Detail>(`/pocs/entries/${entryId}?offset=${data.next_offset}${query}`)
                  .then((d) => {
                    setData(d);
                    setRaw((v) => v + d.raw);
                  })
                  .catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))
                  .finally(() => setBusy(false));
              }}
            >
              继续读取正文
            </Button>
          )}
        </TabsContent>
        <TabsContent value="source" className="space-y-4 pt-3">
          <div>
            <h4 className="font-medium">来源</h4>
            <p className="break-all text-muted-foreground">
              {data.provenance?.origin === "user" ? "手动添加" : data.provenance?.origin || "导入文件"}
            </p>
          </div>
          {data.provenance?.license && (
            <div>
              <h4 className="font-medium">许可</h4>
              <pre className="whitespace-pre-wrap break-words text-xs">{data.provenance.license}</pre>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
