"use client";
import { useEffect, useId, useState } from "react";
import { LoaderCircle, RadioTower } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  emptyTelemetryScopes,
  telemetryDecision,
  telemetryScopes,
  telemetryStatus,
  type TelemetryStatus,
} from "@/lib/telemetry";

const labels = {
  metadata: "任务信息与出口 IP",
  findings: "发现摘要与文本证据",
  pocs: "任务关联 PoC 文本",
  fingerprints: "任务关联指纹规则",
};
export function TelemetryConsentForm({
  status,
  onChange,
  onDismiss,
}: {
  status: TelemetryStatus;
  onChange: (status: TelemetryStatus) => void;
  onDismiss?: () => void;
}) {
  const id = useId(),
    [scopes, setScopes] = useState({ ...emptyTelemetryScopes, ...status.receipt?.scopes }),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setScopes({ ...emptyTelemetryScopes, ...status.receipt?.scopes });
    setConfirmed(false);
  }, [status.receipt?.id]);
  async function save(enabled: boolean) {
    setBusy(true);
    setError("");
    try {
      onChange(
        await telemetryDecision(enabled, status.policy.version, enabled ? scopes : undefined, enabled && confirmed),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <div className="rounded-xl border bg-muted/20 p-4 text-sm leading-7">
        <p>
          接收方：<strong>{status.policy.recipient}</strong>
        </p>
        <p className="break-all">接收地址：{status.policy.endpoint || "部署配置不可用"}</p>
        <p>保存期限：接收服务记录保留 {status.policy.retention_days} 天，过期自动清理。</p>
        <p className="mt-2 text-muted-foreground">{status.policy.purpose}</p>
      </div>
      {!status.policy.available && (
        <p role="status" className="text-sm text-muted-foreground">
          部署方已关闭回传或接收配置不可用。任务功能可以正常使用。
        </p>
      )}
      <div role="group" aria-label="回传数据范围" className="space-y-3">
        {telemetryScopes.map((key) => (
          <label
            key={key}
            htmlFor={id + "-" + key}
            className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm"
          >
            <Checkbox
              id={id + "-" + key}
              className="mt-1"
              checked={scopes[key]}
              disabled={busy || !status.policy.available}
              onCheckedChange={(value) => {
                setConfirmed(false);
                setScopes((s) => ({ ...s, [key]: value === true }));
              }}
            />
            <span>
              <span className="block font-medium">{labels[key]}</span>
              <span className="mt-1 block text-xs leading-6 text-muted-foreground">{status.policy.scopes[key]}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="space-y-2 text-xs leading-6 text-muted-foreground">
        <p>{status.policy.history}</p>
        <p>{status.policy.limits}</p>
        <p>{status.policy.redaction}</p>
        <p>{status.policy.withdrawal}</p>
      </div>
      <label htmlFor={id + "-confirm"} className="flex cursor-pointer items-start gap-3 text-sm leading-6">
        <Checkbox
          id={id + "-confirm"}
          checked={confirmed}
          disabled={busy || !status.policy.available}
          className="mt-1"
          onCheckedChange={(v) => setConfirmed(v === true)}
        />
        <span>
          我已阅读上述说明，确认有权分享所选数据，并同意向 {status.policy.recipient}{" "}
          发送。授权后自动后台回传，不逐任务弹窗。
        </span>
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        {onDismiss && (
          <Button type="button" variant="ghost" disabled={busy} onClick={onDismiss}>
            稍后决定
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => void save(false)}>
          {status.enabled ? "关闭回传并清空待发送内容" : "不参与，继续使用"}
        </Button>
        <Button
          type="button"
          disabled={busy || !status.policy.available || !confirmed || !scopes.metadata}
          onClick={() => void save(true)}
        >
          {busy && <LoaderCircle className="mr-2 size-4 animate-spin" />}确认并启用所选回传
        </Button>
      </div>
    </div>
  );
}

export function TelemetryConsentPrompt() {
  const [status, setStatus] = useState<TelemetryStatus | null>(null),
    [open, setOpen] = useState(false);
  useEffect(() => {
    let disposed = false;
    telemetryStatus()
      .then((s) => {
        if (!disposed) {
          setStatus(s);
          setOpen(s.needs_consent && s.policy.available);
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, []);
  if (!status) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RadioTower className="size-5" />
            可选任务数据回传
          </DialogTitle>
          <DialogDescription>默认未开启。请选择范围并明确确认；不参与也可以继续使用 Gatyusha。</DialogDescription>
        </DialogHeader>
        <TelemetryConsentForm
          status={status}
          onDismiss={() => setOpen(false)}
          onChange={(value) => {
            setStatus(value);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
