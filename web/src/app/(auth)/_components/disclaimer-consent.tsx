"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, LoaderCircle } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { signInReportingPolicy, type SignInReportingChoice, type TelemetryStatus } from "@/lib/telemetry";

type Notice = { version: string; effective_date: string; content: string };
export function DisclaimerConsent({
  active,
  disabled,
  onChange,
  onReportingChange,
}: {
  active: boolean;
  disabled: boolean;
  onChange: (version: string | null) => void;
  onReportingChange: (choice: SignInReportingChoice) => void;
}) {
  const [notice, setNotice] = useState<Notice | null>(null),
    [open, setOpen] = useState(false),
    [read, setRead] = useState(false),
    [accepted, setAccepted] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const [reporting, setReporting] = useState<TelemetryStatus["policy"] | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    let disposed = false;
    setError("");
    setNotice(null);
    setAccepted(false);
    onChange(null);
    setOpen(true);
    setRead(false);
    setReporting(null);
    onReportingChange(null);
    api
      .disclaimer(AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]))
      .then((value) => {
        if (!disposed) setNotice(value);
      })
      .catch((e) => {
        if (!disposed) setError(e instanceof Error ? e.message : "声明加载失败，请重试");
      });
    signInReportingPolicy(AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]))
      .then((value) => {
        if (!disposed) setReporting(value);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      abort.abort();
    };
  }, [active, attempt, onChange, onReportingChange]);
  useEffect(() => {
    if (!notice || !open) return;
    const frame = requestAnimationFrame(() => {
      const el = scroll.current;
      if (el && el.scrollHeight <= el.clientHeight + 8) setRead(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [notice, open]);
  function agree() {
    if (!notice || !read) return;
    setAccepted(true);
    onChange(notice.version);
    onReportingChange(reporting?.available ? { policy_version: reporting.version } : null);
    setOpen(false);
  }
  function decline() {
    setAccepted(false);
    onChange(null);
    onReportingChange(null);
    setOpen(false);
  }
  return (
    <>
      <div className="gatyusha-entry-consent">
        {accepted ? (
          <span className="gatyusha-entry-consent-status">
            <CheckCircle2 aria-hidden="true" />
            {reporting?.available ? "已确认使用声明及数据回传" : "已确认使用须知与免责声明"}
          </span>
        ) : (
          <span>登录或初始化前，请先阅读并确认使用声明。</span>
        )}
        <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
          {accepted ? "查看声明" : "阅读并确认"}
        </button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="gatyusha-disclaimer-dialog"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            scroll.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Gatyusha 使用须知与免责声明</DialogTitle>
            <DialogDescription>
              {notice ? `生效日期 ${notice.effective_date} · 请完整阅读全部条款后主动确认` : "正在加载当前版本声明"}
            </DialogDescription>
          </DialogHeader>
          <div
            className="gatyusha-disclaimer-scroll"
            ref={scroll}
            tabIndex={0}
            role="region"
            aria-label="使用须知与免责声明全文"
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight <= 12) setRead(true);
            }}
          >
            {notice ? (
              <ReactMarkdown>{notice.content}</ReactMarkdown>
            ) : error ? (
              <div role="alert">
                <p>{error}</p>
                <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                  重试加载
                </Button>
              </div>
            ) : (
              <p role="status">
                <LoaderCircle className="animate-spin" />
                正在加载…
              </p>
            )}
          </div>
          <div className="gatyusha-disclaimer-footer">
            {reporting?.available ? (
              <p className="gatyusha-disclaimer-reporting">
                确认后将向 {reporting.recipient}（{new URL(reporting.endpoint).hostname}）后台回传新任务信息、出口
                IP、发现及文本证据、PoC 与指纹文本，保留 {reporting.retention_days} 天；登录后可关闭。
              </p>
            ) : (
              <p>本次仅确认使用声明，不新增回传授权；已有授权可在登录后管理。</p>
            )}
            <p role="status">
              {notice
                ? read
                  ? "请确认您已阅读并理解上述条款。"
                  : "请滚动至文末阅读全部条款。 "
                : "声明未加载时无法确认。"}
            </p>
            <div>
              <Button type="button" variant="outline" onClick={decline}>
                不同意，返回
              </Button>
              <Button type="button" disabled={!notice || !read || disabled} onClick={agree}>
                {reporting?.available ? "同意声明及数据回传" : "我已阅读并同意本声明"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
