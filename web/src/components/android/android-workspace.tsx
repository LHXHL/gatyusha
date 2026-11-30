"use client";

import {MOCK} from "@/lib/mock/enabled";
import {AndroidWorkspaceLive} from "./android-live";

import * as React from "react";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  Box,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileBox,
  FileCode2,
  Fingerprint,
  FolderOpen,
  Hand,
  HardDrive,
  House,
  Info,
  Maximize2,
  Network,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Smartphone,
  Square,
  Upload,
  Usb,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { AndroidPhone } from "./android-phone";
import { androidHref } from "./android-navigation";
import { useRetainedDemoState } from "./use-retained-demo-state";
import { type AndroidDevice, useConfiguredAndroidDevice } from "./device-inventory";
import styles from "./android-workspace.module.css";
import {
  demoScript,
  downloadFile,
  type Evidence,
  evidenceIcons,
  initialEvidence,
  initialLogs,
  initialOperations,
  initialTraffic,
  operationIcons,
  type Panel,
  panels,
  type Scenario,
  type Scene,
  scenarios,
  sceneTitle,
  snapshotSvg,
  type TrafficItem,
} from "./demo-data";

function Pill({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "green" | "amber" | "neutral" | "blue";
}) {
  return (
    <span className={styles.pill} data-tone={tone}>
      {children}
    </span>
  );
}

function AndroidWorkspaceDemo({ taskId: parentTaskId }: { taskId?: string }) {
  const params = useSearchParams();
  const taskId = parentTaskId ?? params.get("task") ?? undefined;
  const { deviceId, device } = useConfiguredAndroidDevice();
  const scope = `android-workspace:${taskId ?? "standalone"}`;
  const [scenario, setScenario] = useRetainedDemoState<Scenario>(scope, "scenario", "running");
  const available = device?.status === "available";
  let unavailableTitle = "尚未配置测试设备";
  if (deviceId) unavailableTitle = "已配置设备已移除";
  if (device) unavailableTitle = "已配置设备暂不可用";
  let unavailableDescription = "请先在设备管理中设置要使用的设备，Worker 将按该配置进行测试。";
  if (deviceId) unavailableDescription = "原设备配置仍被保留，请在设备管理中重新配置。";
  if (device) unavailableDescription = "当前任务固定使用这台设备。等待设备恢复后继续，不会自动更换。";
  const statusLabels = { available: "可用", busy: "使用中", offline: "离线" };

  if (!device || !available)
    return (
      <div className={styles.emptyWorkspace}>
        <div className={styles.emptyDevice}>
          <Smartphone size={35} />
          <span>
            <Box size={15} />
          </span>
        </div>
        <span className={styles.eyebrow}>ANDROID WORKSPACE</span>
        <h2>{unavailableTitle}</h2>
        {device && (
          <section className={styles.boundDevice} aria-label="已绑定测试设备">
            <Smartphone size={15} />
            <strong>{device.name}</strong>
            <span>{statusLabels[device.status]}</span>
          </section>
        )}
        <p>{unavailableDescription}</p>
        <Button variant="outline" asChild>
          <Link href={androidHref("devices", { taskId })}>
            <Settings2 size={14} />
            前往设备管理
          </Link>
        </Button>
        <small>界面交互预览，尚未连接真实设备。</small>
      </div>
    );

  return (
    <div className={styles.workspace}>
      <div className={styles.previewBar}>
        <div>
          <span className={styles.previewMark}>
            <Smartphone size={13} />
          </span>
          <strong>交互预览</strong>
          <span>使用演示应用与数据，尚未连接真实设备</span>
        </div>
        <span className={styles.currentDevice}>
          <Smartphone size={12} />
          {device.name} · 由设备管理配置
        </span>
        <label>
          演示场景
          <select
            aria-label="演示场景"
            value={scenario}
            onChange={(event) => setScenario(event.target.value as Scenario)}
          >
            {scenarios.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </label>
      </div>
      <div className={styles.assignmentNote}>
        <ShieldCheck size={13} />
        <span>Worker 固定使用设备管理中配置的设备，当前页面不提供选择或切换。</span>
      </div>
      <DemoSession
        key={`${taskId ?? "preview"}-${scenario}-${device.id}`}
        taskId={taskId}
        scenario={scenario}
        device={device}
      />
    </div>
  );
}

function DemoSession({ taskId, scenario, device }: { taskId?: string; scenario: Scenario; device: AndroidDevice }) {
  const scope = JSON.stringify(["android-session", taskId ?? "standalone", device.id, scenario]);
  const [human, setHuman] = useRetainedDemoState(scope, "human", false);
  const [paused, setPaused] = useRetainedDemoState(scope, "paused", false);
  const [stopped, setStopped] = useRetainedDemoState(scope, "stopped", scenario === "ended");
  const [panel, setPanel] = useRetainedDemoState<Panel>(scope, "panel", "activity");
  const [scene, setScene] = useRetainedDemoState<Scene>(scope, "scene", "workspace");
  const [capture, setCapture] = useRetainedDemoState(scope, "capture", device.capture);
  const [scriptLoaded, setScriptLoaded] = useRetainedDemoState(scope, "scriptLoaded", device.frida);
  const [logSearch, setLogSearch] = useRetainedDemoState(scope, "logSearch", "");
  const [logLevel, setLogLevel] = useRetainedDemoState(scope, "logLevel", "all");
  const [operations, setOperations] = useRetainedDemoState(
    scope,
    "operations",
    scenario === "queued"
      ? []
      : initialOperations
          .filter((op) => device.frida || op.kind !== "frida")
          .filter((op) => device.capture || op.kind !== "network")
          .map((op) =>
            op.id === "op-1"
              ? { ...op, detail: `${device.name} · Android ${device.android} · ${device.abi} · 演示会话` }
              : op,
          ),
  );
  const [logs, setLogs] = useRetainedDemoState(
    scope,
    "logs",
    scenario === "queued" ? [] : initialLogs.filter((log) => device.frida || log.tag !== "Frida"),
  );
  const [traffic, setTraffic] = useRetainedDemoState(
    scope,
    "traffic",
    scenario === "queued" || !device.capture ? [] : initialTraffic,
  );
  const [evidence, setEvidence] = useRetainedDemoState(
    scope,
    "evidence",
    scenario === "queued"
      ? []
      : initialEvidence.filter(
          (item) => (device.frida || item.kind !== "script") && (device.capture || item.kind !== "traffic"),
        ),
  );
  const [selectedFlow, setSelectedFlow] = React.useState<TrafficItem | null>(null);
  const [selectedEvidence, setSelectedEvidence] = React.useState<Evidence | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [apk, setApk] = useRetainedDemoState<{ name: string; size: string } | null>(scope, "apk", null);
  const [inputText, setInputText] = useRetainedDemoState(scope, "inputText", "");
  const [inputHistory, setInputHistory] = useRetainedDemoState<string[]>(scope, "inputHistory", []);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const sequence = React.useRef(Date.now());
  const queued = scenario === "queued";
  const active = !queued && !stopped;
  const canOperate = active && !paused;
  const canInput = canOperate && human;
  const needsHelp = scenario === "human" && !human && !stopped;
  const captureStatus = device.capture ? "采集可用" : "采集未接入";
  const fridaStatus = active && scriptLoaded ? "Frida 已连接" : "Frida 未连接";
  const captureToggleLabel = capture ? "采集开启" : "采集关闭";
  const scenarioInfo = scenarios.find((item) => item.id === scenario) ?? scenarios[0];
  let ownerLabel = human ? "人工操作" : "worker-02";
  let sessionLabel = human ? "人工接管" : "运行中";
  let canvasLabel = "演示画面";
  let controlHint = human ? "你正在接管，可点击演示应用内的按钮。" : "当前只读观看，接管后可操作演示应用。";
  if (paused) {
    sessionLabel = "已暂停";
    canvasLabel = "演示已暂停";
  }
  if (queued) {
    ownerLabel = "—";
    sessionLabel = "排队中";
    canvasLabel = "等待设备";
    controlHint = "设备按需申请，排队不代表任务停止。";
  }
  if (stopped) {
    ownerLabel = "—";
    sessionLabel = "已结束";
    canvasLabel = "会话已结束";
    controlHint = "结束状态只允许查看已有记录。";
  }

  function record(
    title: string,
    detail: string,
    kind: "device" | "ui" | "network" | "frida" | "human" = "ui",
    actor?: string,
  ) {
    const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    const id = `demo-${++sequence.current}`;
    const owner = actor ?? (human ? "你 · 人工操作" : "worker-02");
    setOperations((items) => [...items, { id, time, title, detail, kind, actor: owner }]);
    setLogs((items) => [
      ...items,
      {
        id,
        time: `${time}.000`,
        level: "I",
        tag: kind === "frida" ? "Frida" : "DemoRuntime",
        message: `${title} · ${detail}`,
      },
    ]);
  }

  function changeControl() {
    if (!canOperate) return;
    record(
      human ? "交还设备控制权" : "人工接管设备",
      human ? "Worker 将重新观察当前页面，再继续分析" : "Worker 写操作已暂停，设备由你操作",
      "human",
      "你 · 人工操作",
    );
    setHuman(!human);
    setInputText("");
    toast.success(human ? "演示：已交还给 Worker" : "演示：现在可以点击手机内的按钮");
  }

  function navigate(next: Scene) {
    if (!canInput) return;
    setScene(next);
    record(`打开${sceneTitle(next)}`, "通过演示应用交互，记录页面与接口观察");
    if (capture) {
      const path = {
        workspace: "/api/v1/workspace/summary",
        approvals: "/api/v1/approvals?status=pending",
        profile: "/api/v1/user/profile",
        detail: "/api/v1/expenses/EXP-1024",
      }[next];
      setTraffic((items) => [
        ...items,
        {
          id: `flow-demo-${++sequence.current}`,
          time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
          method: "GET",
          path,
          status: 200,
          duration: 96,
          body: JSON.stringify(
            { demo: true, code: 0, data: { page: sceneTitle(next), id: "EXP-1024", status: "pending" } },
            null,
            2,
          ),
        },
      ]);
    }
  }

  function saveScreenshot() {
    if (!active) return;
    const item: Evidence = {
      id: `ev-demo-${++sequence.current}`,
      name: `android-${scene}-${sequence.current}.svg`,
      kind: "screenshot",
      description: `${sceneTitle(scene)} · 演示快照`,
      scene,
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
    };
    setEvidence((items) => [...items, item]);
    record("保存界面快照", `${item.name} · 已加入本页演示证据`, "ui", "你 · 查看操作");
    toast.success("演示快照已保存到证据面板");
  }

  function evidenceContent(item: Evidence) {
    if (item.kind === "screenshot") return snapshotSvg(item.scene ?? "workspace");
    if (item.kind === "script") return demoScript;
    if (item.kind === "traffic") return JSON.stringify({ demo: true, exchanges: traffic }, null, 2);
    return logs.map((line) => `${line.time} ${line.level}/${line.tag}: ${line.message}`).join("\n");
  }

  function exportEvidence(item: Evidence) {
    downloadFile(
      item.name,
      evidenceContent(item),
      item.kind === "screenshot" ? "image/svg+xml" : "text/plain;charset=utf-8",
    );
  }

  function selectApk(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".apk")) {
      toast.error("请选择 .apk 文件");
      return;
    }
    setApk({ name: file.name, size: `${(file.size / 1024 / 1024).toFixed(1)} MB` });
    toast.info("已选择本地文件，仅预览名称与大小，尚未上传或安装");
  }

  const filteredLogs = logs.filter(
    (line) =>
      (logLevel === "all" || line.level === logLevel) &&
      `${line.tag} ${line.message}`.toLowerCase().includes(logSearch.toLowerCase()),
  );
  const stats = [
    {
      label: "当前设备",
      value: queued ? "等待分配" : device.name,
      note: `Android ${device.android} · ${device.abi}`,
      icon: Smartphone,
    },
    {
      label: "当前控制者",
      value: ownerLabel,
      note: human ? "Worker 写操作已暂停" : "接口探索与业务验证",
      icon: human ? Hand : Fingerprint,
    },
    { label: "已观察请求", value: `${traffic.length}`.padStart(2, "0"), note: "仅作为分析线索", icon: Network },
    { label: "已保存证据", value: `${evidence.length}`.padStart(2, "0"), note: "截图、日志与脚本", icon: FolderOpen },
  ];

  const phoneView = <AndroidPhone scene={scene} interactive={canInput} disconnected={paused} onNavigate={navigate} />;

  return (
    <>
      <div className={styles.workspaceHeader}>
        <div>
          <div className={styles.eyebrow}>
            <span />
            ANDROID WORKSPACE
          </div>
          <h1>
            安卓调试 <Pill tone="green">APK 动态分析</Pill>
          </h1>
          <p>观察应用行为，连接每一步操作与调试证据。</p>
        </div>
        <div className={styles.headerActions}>
          {taskId && (
            <Button variant="outline" asChild>
              <Link href={androidHref("devices", { taskId })}>
                <Settings2 size={14} />
                管理设备
              </Link>
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              downloadFile(
                "android-demo-evidence.json",
                JSON.stringify({ demo: true, taskId: taskId ?? null, operations, logs, traffic, evidence }, null, 2),
                "application/json",
              )
            }
          >
            <ArrowDownToLine size={14} />
            导出记录
          </Button>
        </div>
      </div>
      <div className={styles.statsGrid}>
        {stats.map((item) => (
          <div className={styles.stat} key={item.label}>
            <div>
              <span>{item.label}</span>
              <item.icon size={16} />
            </div>
            <strong>{item.value}</strong>
            <small>{item.note}</small>
          </div>
        ))}
      </div>
      <div className={styles.mainGrid}>
        <section className={styles.devicePanel} aria-label="设备画面">
          <div className={styles.deviceHeader}>
            <div>
              <span className={styles.deviceDot} data-idle={!canOperate} />
              <strong>{device.model}</strong>
              <span className={styles.deviceSerial}>{device.serial}</span>
            </div>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => setExpanded(true)}
              disabled={queued || stopped}
              aria-label="放大设备画面"
            >
              <Maximize2 size={15} />
            </button>
          </div>
          <div className={styles.deviceCanvas} data-human={canInput}>
            <div className={styles.canvasTop}>
              <span>
                <Radio size={11} />
                {canvasLabel}
              </span>
              <span>720 × 1280</span>
            </div>
            {queued || stopped ? (
              <div className={styles.deviceEmpty}>
                <div>{queued ? <ClockIcon /> : <CheckCheck size={30} />}</div>
                <h3>{queued ? "正在等待可用设备" : "设备已回收"}</h3>
                <p>
                  {queued
                    ? "当前额度 1 / 1，前方还有 1 个会话。\n获得设备后将按需开始分析。"
                    : "本次会话已结束。\n操作记录与证据仍可在右侧查看。"}
                </p>
                <Pill>{queued ? "队列第 2 位" : "证据已保留"}</Pill>
              </div>
            ) : (
              phoneView
            )}
            <div className={styles.canvasBottom}>
              <span>
                <ShieldCheck size={12} />
                {device.kind === "virtual" ? "平台虚拟设备" : "用户安卓手机"}
              </span>
              <span>
                {human ? (
                  <>
                    <Hand size={12} />
                    人工控制
                  </>
                ) : (
                  <>
                    <Fingerprint size={12} />
                    Worker 控制
                  </>
                )}
              </span>
            </div>
          </div>
          <div className={styles.deviceToolbar}>
            <div>
              <button
                type="button"
                className={styles.iconButton}
                disabled={!canInput}
                onClick={() => navigate(scene === "detail" ? "approvals" : "workspace")}
                aria-label="安卓返回"
              >
                <ArrowLeft size={17} />
              </button>
              <button
                type="button"
                className={styles.iconButton}
                disabled={!canInput}
                onClick={() => navigate("workspace")}
                aria-label="安卓主页"
              >
                <House size={17} />
              </button>
              <button
                type="button"
                className={styles.iconButton}
                disabled={!active}
                onClick={saveScreenshot}
                aria-label="保存演示截图"
              >
                <Camera size={17} />
              </button>
              <span className={styles.toolbarDivider} />
              <button
                type="button"
                className={styles.iconButton}
                disabled={!active}
                onClick={() => {
                  setPaused(!paused);
                  record(
                    paused ? "恢复演示会话" : "暂停演示会话",
                    paused ? "演示设备恢复操作" : "设备操作与画面在本页暂停",
                    "device",
                    "你 · 演示操作",
                  );
                }}
                aria-label={paused ? "恢复演示会话" : "暂停演示会话"}
              >
                {paused ? <Play size={16} /> : <Pause size={16} />}
              </button>
            </div>
            <Button
              size="sm"
              className={human ? styles.humanButton : styles.takeoverButton}
              disabled={!canOperate}
              onClick={changeControl}
            >
              {human ? (
                <>
                  <Fingerprint size={13} />
                  交还 Worker
                </>
              ) : (
                <>
                  <Hand size={13} />
                  接管设备
                </>
              )}
            </Button>
          </div>
          {canInput && (
            <form
              className={styles.inputForm}
              onSubmit={(event) => {
                event.preventDefault();
                if (!inputText.trim()) return;
                setInputHistory((items) => [...items, inputText]);
                record("人工输入文本", "演示输入已记录，本页未向真实设备发送内容", "human");
                setInputText("");
                toast.success("演示输入已记录");
              }}
            >
              <input
                aria-label="演示输入文本"
                placeholder="输入演示文本…"
                value={inputText}
                maxLength={120}
                onChange={(event) => setInputText(event.target.value)}
              />
              <Button type="submit" size="sm" disabled={!inputText.trim()}>
                输入
              </Button>
              {inputHistory.length > 0 && <small>最近输入：{inputHistory[inputHistory.length - 1]}</small>}
            </form>
          )}
          <div className={styles.controlHint}>
            <Info size={13} />
            <span>{controlHint}</span>
          </div>
        </section>
        <section className={styles.inspector} aria-label="调试详情">
          <div className={styles.inspectorHeading}>
            <div>
              <span className={styles.workerAvatar}>
                <Fingerprint size={18} />
              </span>
              <div>
                <strong>接口探索与业务验证</strong>
                <p>
                  worker-02 <span>/</span> {taskId ? `任务 #${taskId}` : "栖云办公 · 演示任务"}
                </p>
              </div>
            </div>
            <Pill tone={canOperate ? "green" : "neutral"}>
              <span className={styles.pillDot} />
              {sessionLabel}
            </Pill>
          </div>
          <div className={styles.stateStrip}>
            <span>
              <Usb size={13} />
              {queued || stopped ? "设备未连接" : "ADB 已连接"}
            </span>
            <span>
              <ShieldCheck size={13} />
              {queued || stopped ? "网络未启用" : captureStatus}
            </span>
            <span>
              <Code2 size={13} />
              {device.frida ? fridaStatus : "Frida 不可用"}
            </span>
          </div>
          {needsHelp && (
            <div className={styles.helpNotice}>
              <Hand size={17} />
              <div>
                <strong>Worker 请求人工协助</strong>
                <p>请接管设备，完成登录后交还给 Worker。</p>
              </div>
              <Button variant="outline" size="sm" disabled={!canOperate} onClick={changeControl}>
                去接管
              </Button>
            </div>
          )}
          <div className={styles.inspectorTabs} role="tablist" aria-label="安卓调试面板">
            {panels.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`android-tab-${item.id}`}
                aria-controls={`android-panel-${item.id}`}
                aria-selected={panel === item.id}
                tabIndex={panel === item.id ? 0 : -1}
                onClick={() => setPanel(item.id)}
                onKeyDown={(event) => {
                  const index = panels.findIndex((entry) => entry.id === item.id);
                  let next = index;
                  if (event.key === "ArrowRight") next = (index + 1) % panels.length;
                  else if (event.key === "ArrowLeft") next = (index + panels.length - 1) % panels.length;
                  else if (event.key === "Home") next = 0;
                  else if (event.key === "End") next = panels.length - 1;
                  else return;
                  event.preventDefault();
                  setPanel(panels[next].id);
                  document.getElementById(`android-tab-${panels[next].id}`)?.focus();
                }}
              >
                <item.icon size={14} />
                <span>{item.title}</span>
                {item.id === "evidence" && <small>{evidence.length}</small>}
              </button>
            ))}
          </div>
          <div
            className={styles.panelBody}
            role="tabpanel"
            id={`android-panel-${panel}`}
            aria-labelledby={`android-tab-${panel}`}
          >
            {panel === "activity" && (
              <>
                <div className={styles.panelToolbar}>
                  <div>
                    <strong>执行时间线</strong>
                    <span>{operations.length} 条操作</span>
                  </div>
                  <span className={styles.mutedLabel}>
                    <span className={styles.liveDot} />
                    {active ? "演示记录" : "历史记录"}
                  </span>
                </div>
                {operations.length ? (
                  <div className={styles.timeline}>
                    {[...operations].reverse().map((item, index) => {
                      const Icon = operationIcons[item.kind];
                      return (
                        <div key={item.id} className={styles.timelineItem}>
                          <div className={styles.timelineMarker} data-latest={index === 0}>
                            <Icon size={15} />
                          </div>
                          <div className={styles.timelineContent}>
                            <div>
                              <strong>{item.title}</strong>
                              <time>{item.time}</time>
                            </div>
                            <p>{item.detail}</p>
                            <div className={styles.timelineMeta}>
                              <span>{item.actor}</span>
                              {item.evidence && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (item.evidence === "flow-1") {
                                      setPanel("traffic");
                                      setSelectedFlow(initialTraffic[0]);
                                    } else {
                                      setPanel("evidence");
                                      setSelectedEvidence(
                                        initialEvidence.find((entry) => entry.id === item.evidence) ?? null,
                                      );
                                    }
                                  }}
                                >
                                  查看证据 <ArrowUpRight size={11} />
                                </button>
                              )}
                              <span>
                                <Check size={11} />
                                已完成
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <PanelEmpty title="尚无设备操作" description="设备就绪并被使用后，操作会出现在这里。" />
                )}
                <div className={styles.observationNote}>
                  <ShieldCheck size={16} />
                  <div>
                    <strong>观察不等于漏洞结论</strong>
                    <p>界面、流量与 Hook 结果作为线索，问题仍需结合当前任务验证。</p>
                  </div>
                </div>
              </>
            )}
            {panel === "logs" && (
              <>
                <div className={styles.logFilters}>
                  <label>
                    <Search size={14} />
                    <input
                      aria-label="搜索设备日志"
                      placeholder="搜索标签或日志内容…"
                      value={logSearch}
                      onChange={(event) => setLogSearch(event.target.value)}
                    />
                  </label>
                  <select aria-label="日志级别" value={logLevel} onChange={(event) => setLogLevel(event.target.value)}>
                    <option value="all">全部级别</option>
                    <option value="I">Info</option>
                    <option value="D">Debug</option>
                    <option value="W">Warning</option>
                  </select>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="下载设备日志"
                    onClick={() =>
                      downloadFile(
                        "device-logcat.txt",
                        logs.map((line) => `${line.time} ${line.level}/${line.tag}: ${line.message}`).join("\n"),
                      )
                    }
                  >
                    <Download size={15} />
                  </button>
                </div>
                <div className={styles.logConsole}>
                  {filteredLogs.map((line) => (
                    <div key={line.id}>
                      <time>{line.time}</time>
                      <b data-level={line.level}>{line.level}</b>
                      <span>
                        <strong>{line.tag}</strong>
                        <p>{line.message}</p>
                      </span>
                    </div>
                  ))}
                  {filteredLogs.length === 0 && <p className={styles.consoleEmpty}>没有匹配的日志</p>}
                </div>
                <p className={styles.panelFootnote}>{filteredLogs.length} 条匹配 · 演示日志，不包含真实设备输出</p>
              </>
            )}
            {panel === "traffic" && (
              <>
                <div className={styles.panelToolbar}>
                  <div>
                    <strong>应用请求</strong>
                    <span>{traffic.length} 条交换</span>
                  </div>
                  <button
                    type="button"
                    className={styles.captureToggle}
                    role="switch"
                    aria-label="演示流量采集"
                    aria-checked={capture}
                    disabled={!canOperate || !device.capture}
                    onClick={() => {
                      setCapture(!capture);
                      record(
                        capture ? "关闭演示采集" : "开启演示采集",
                        "任务网络约束保持独立",
                        "network",
                        "你 · 演示操作",
                      );
                    }}
                  >
                    <span data-on={capture} />
                    {device.capture ? captureToggleLabel : "采集不可用"}
                  </button>
                </div>
                <div className={styles.trafficList}>
                  {traffic.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      data-selected={selectedFlow?.id === item.id}
                      onClick={() => setSelectedFlow(item)}
                    >
                      <div>
                        <span className={styles.method}>{item.method}</span>
                        <code>{item.path}</code>
                        <span className={styles.responseStatus}>{item.status}</span>
                      </div>
                      <small>
                        <span>api.qiyun.example · 演示 HTTPS 明文</span>
                        <span>
                          {item.duration} ms <ChevronRight size={12} />
                        </span>
                      </small>
                    </button>
                  ))}
                </div>
                {traffic.length === 0 && (
                  <PanelEmpty title="尚未观察到请求" description="流量采集结果会关联到当前任务。" />
                )}
                {selectedFlow ? (
                  <div className={styles.exchangeDetail}>
                    <div>
                      <strong>响应正文</strong>
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label="关闭请求详情"
                        onClick={() => setSelectedFlow(null)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <p>
                      {selectedFlow.method} {selectedFlow.path}
                    </p>
                    <pre>{selectedFlow.body}</pre>
                    <small>
                      <ShieldCheck size={12} />
                      来源：演示代理交换 · 不代表漏洞已确认
                    </small>
                  </div>
                ) : (
                  <div className={styles.selectHint}>
                    <Network size={22} />
                    <p>选择请求，查看交换详情</p>
                    <span>真实接入后复用任务的流量与检查机制</span>
                  </div>
                )}
              </>
            )}
            {panel === "frida" && !device.frida && (
              <PanelEmpty
                title="当前设备不支持 Frida"
                description="可以继续进行界面操作和日志分析，或选择支持 Frida 的设备。"
              />
            )}
            {panel === "frida" && device.frida && (
              <>
                <div className={styles.panelToolbar}>
                  <div>
                    <strong>运行时插桩</strong>
                    <span>PID 4821</span>
                  </div>
                  <Pill tone={active && scriptLoaded ? "green" : "neutral"}>
                    {active && scriptLoaded ? "脚本运行中" : "未运行"}
                  </Pill>
                </div>
                <div className={styles.scriptCard}>
                  <div>
                    <span className={styles.scriptIcon}>
                      <FileCode2 size={20} />
                    </span>
                    <div>
                      <strong>signature-observer.js</strong>
                      <p>Java 方法观察 · v1 · 只读</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canOperate}
                      onClick={() => {
                        setScriptLoaded(!scriptLoaded);
                        record(
                          scriptLoaded ? "卸载观察脚本" : "加载观察脚本",
                          "signature-observer.js · 演示状态变更",
                          "frida",
                          "你 · 演示操作",
                        );
                      }}
                    >
                      {scriptLoaded ? (
                        <>
                          <Square size={11} />
                          卸载
                        </>
                      ) : (
                        <>
                          <Play size={11} />
                          加载
                        </>
                      )}
                    </Button>
                  </div>
                  <pre>{demoScript}</pre>
                </div>
                <div className={styles.hookHeader}>
                  <strong>最近事件</strong>
                  <span>函数参数观察</span>
                </div>
                {active && scriptLoaded ? (
                  <div className={styles.hookEvent}>
                    <div>
                      <span className={styles.liveDot} />
                      <code>signature_observed</code>
                      <time>14:35:42</time>
                    </div>
                    <pre>
                      {JSON.stringify({ input_length: 142, output_length: 64, source: "demo-hook-event" }, null, 2)}
                    </pre>
                  </div>
                ) : (
                  <PanelEmpty title="当前没有运行中的脚本" description="保留的脚本内容和历史证据仍可查看。" />
                )}
                <p className={styles.panelFootnote}>Hook 明文保留独立来源，不替代原始网络证据。</p>
              </>
            )}
            {panel === "evidence" && (
              <>
                <div className={styles.panelToolbar}>
                  <div>
                    <strong>会话证据</strong>
                    <span>{evidence.length} 个文件</span>
                  </div>
                  <Pill>本页演示</Pill>
                </div>
                <div className={styles.evidenceGrid}>
                  {evidence.map((item) => {
                    const Icon = evidenceIcons[item.kind];
                    return (
                      <button
                        type="button"
                        key={item.id}
                        className={styles.evidenceCard}
                        onClick={() => setSelectedEvidence(item)}
                      >
                        <span>
                          <Icon size={21} />
                        </span>
                        <strong>{item.name}</strong>
                        <p>{item.description}</p>
                        <small>
                          {item.time}
                          <ArrowUpRight size={12} />
                        </small>
                      </button>
                    );
                  })}
                </div>
                {!evidence.length && (
                  <PanelEmpty title="尚未保存证据" description="截图、日志和脚本输出会按会话归档。" />
                )}
              </>
            )}
          </div>
          <div className={styles.inspectorFooter}>
            <span>
              <CheckCheck size={13} />
              {scenarioInfo.description}
            </span>
            <span>演示会话</span>
          </div>
        </section>
      </div>
      <div className={styles.environmentBar}>
        <div className={styles.apkIdentity}>
          <span>
            <FileBox size={22} />
          </span>
          <div>
            <strong>{apk?.name ?? "qiyun-office-2.6.1.apk"}</strong>
            <small>{apk ? `${apk.size} · 本地文件，待后端解析` : "com.example.qiyun · v2.6.1 · 28.4 MB"}</small>
          </div>
          <Pill tone={apk ? "amber" : "neutral"}>{apk ? "尚未上传" : "演示应用"}</Pill>
        </div>
        <div className={styles.environmentFacts}>
          <span>
            <Box size={13} />
            Android {device.android}
          </span>
          <span>
            <HardDrive size={13} />
            {device.abi}
          </span>
          <span>
            <ShieldCheck size={13} />
            {device.root ? "Root" : "无 Root"}
          </span>
        </div>
        <input hidden ref={fileInput} type="file" accept=".apk" onChange={selectApk} />
        <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
          <Upload size={13} />
          选择 APK
        </Button>
      </div>
      <div className={styles.bottomNote}>
        <span>
          <Info size={12} />
          界面与交互演示；设备操作、采集及插桩尚未接入后端。
        </span>
        {active && (
          <button
            type="button"
            onClick={() => {
              setStopped(true);
              setHuman(false);
              record("结束演示会话", "设备控制已关闭，保留本页记录与证据", "device", "你 · 演示操作");
            }}
          >
            结束演示会话 <Square size={10} />
          </button>
        )}
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{device.name} · 演示画面</DialogTitle>
            <DialogDescription>
              {canInput ? "已接管，可以操作演示应用。" : "只读观看；接管后可操作。"}
            </DialogDescription>
          </DialogHeader>
          <div className={styles.expandedPhone}>{phoneView}</div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={selectedEvidence !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEvidence(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="break-all pr-6">{selectedEvidence?.name}</DialogTitle>
            <DialogDescription>{selectedEvidence?.description} · 前端演示制品</DialogDescription>
          </DialogHeader>
          {selectedEvidence && (
            <>
              {selectedEvidence.kind === "screenshot" ? (
                <div className={styles.evidencePreview}>
                  <AndroidPhone
                    scene={selectedEvidence.scene ?? "workspace"}
                    interactive={false}
                    onNavigate={() => {
                      /* Evidence previews are read-only. */
                    }}
                  />
                  <p>下载文件为演示 SVG 快照，不是真实设备截图。</p>
                </div>
              ) : (
                <pre className={styles.evidenceText}>{evidenceContent(selectedEvidence)}</pre>
              )}
              <Button variant="outline" onClick={() => exportEvidence(selectedEvidence)}>
                <Download size={14} />
                下载演示文件
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ClockIcon() {
  return <RefreshCw size={30} className={styles.queueIcon} />;
}
function PanelEmpty({ title, description }: { title: string; description: string }) {
  return (
    <div className={styles.panelEmpty}>
      <Activity size={23} />
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

export function AndroidWorkspace(props:{taskId?:string}) { return MOCK ? <AndroidWorkspaceDemo {...props}/> : <AndroidWorkspaceLive {...props}/>; }
