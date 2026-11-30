"use client";

import {MOCK} from "@/lib/mock/enabled";
import {AndroidSettingsLive} from "./android-live";

import * as React from "react";

import {
  Box,
  CheckCheck,
  Code2,
  Cpu,
  Fingerprint,
  HardDrive,
  Info,
  MonitorPlay,
  Network,
  Save,
  Server,
  Settings2,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useRetainedDemoState } from "./use-retained-demo-state";

import styles from "./android-workspace.module.css";

const storageKey = "gatyusha-android-preview-settings-v1";
interface PreviewSettings {
  concurrency: string;
  idle: string;
  quality: string;
  capture: boolean;
}
const defaults: PreviewSettings = { concurrency: "1", idle: "15", quality: "720p", capture: true };

function AndroidSettingsDemo() {
  const [settings, setSettings] = useRetainedDemoState("android-runtime", "draft", defaults);
  const [loaded, setLoaded] = useRetainedDemoState("android-runtime", "loaded", false);
  React.useEffect(() => {
    if (loaded) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (
        saved &&
        ["1", "2", "3"].includes(saved.concurrency) &&
        ["5", "15", "30"].includes(saved.idle) &&
        ["720p", "1080p"].includes(saved.quality) &&
        typeof saved.capture === "boolean"
      )
        setSettings(saved);
    } catch {
      /* Invalid or unavailable local storage leaves preview defaults intact. */
    }
    setLoaded(true);
  }, [loaded, setLoaded, setSettings]);

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(settings));
      toast.success("已保存到当前浏览器，仅影响配置预览");
    } catch {
      toast.error("浏览器存储不可用，配置仍保留在本页");
    }
  }

  return (
    <div className={styles.workspace}>
      <div className={styles.previewBar}>
        <div>
          <Info size={14} />
          <strong>配置预览</strong>
          <span>示例节点与镜像，尚未部署安卓运行环境</span>
        </div>
      </div>
      <div className={styles.settingsHero}>
        <div>
          <div className={styles.eyebrow}>ANDROID RUNTIME</div>
          <h1>安卓运行环境</h1>
          <p>管理设备资源与分析能力，为 Worker 提供按需使用的安卓环境。</p>
        </div>
        <Button onClick={save}>
          <Save size={14} />
          保存本机预览
        </Button>
      </div>
      <div className={styles.settingsGrid}>
        <div>
          <section className={styles.settingsCard}>
            <h2>
              <Server size={17} />
              运行节点
            </h2>
            <p>设备由运行节点统一调度，任务结束后自动回收。</p>
            <div className={styles.settingsNode}>
              <span>
                <Server size={23} />
              </span>
              <div>
                <strong>Android Runtime 01</strong>
                <p>Linux · Docker + KVM · 本地运行节点示例</p>
              </div>
              <span className={styles.pill}>演示节点</span>
            </div>
            <div className={styles.capabilityGrid}>
              {[
                { icon: Cpu, title: "KVM 硬件加速" },
                { icon: Smartphone, title: "ADB / 界面操作" },
                { icon: ShieldCheck, title: "Root / 证书注入" },
                { icon: Code2, title: "Frida Java / Native" },
                { icon: Network, title: "任务网络与采集" },
                { icon: MonitorPlay, title: "WebRTC 实时画面" },
              ].map((item) => (
                <span key={item.title}>
                  <item.icon size={14} />
                  {item.title}
                  <span className="ml-auto text-[9px] opacity-60">待实测</span>
                </span>
              ))}
            </div>
            <div className={styles.settingsPlaceholder}>
              <Info size={15} />
              <span>真实节点接入后，分别显示组件安装、连接和实际能力检测结果。</span>
            </div>
          </section>
          <section className={styles.settingsCard}>
            <h2>
              <Box size={17} />
              系统镜像
            </h2>
            <p>固定经过验证的系统与工具版本，按 APK 能力要求匹配。</p>
            <div className={styles.settingsNode}>
              <span>
                <Smartphone size={23} />
              </span>
              <div>
                <strong>AOSP Android 14</strong>
                <p>API 34 · x86_64 · 分析镜像示例</p>
              </div>
              <span className={styles.pill} data-tone="green">
                默认档案
              </span>
            </div>
            <div className={styles.capabilityGrid}>
              <span>
                <HardDrive size={14} />
                独立会话数据
              </span>
              <span>
                <Fingerprint size={14} />
                支持插桩的档案
              </span>
              <span>
                <CheckCheck size={14} />
                干净基线恢复
              </span>
              <span>
                <Network size={14} />
                固定任务出口
              </span>
            </div>
            <div className={styles.settingsPlaceholder}>
              <Info size={15} />
              <span>ARM-only APK 需匹配兼容设备；界面预览不代表镜像已完成真实验收。</span>
            </div>
          </section>
        </div>
        <div>
          <section className={styles.settingsCard}>
            <h2>
              <Settings2 size={17} />
              设备与会话
            </h2>
            <p>按需申请，worker 不使用时不启动设备。</p>
            <div className={styles.settingRow}>
              <div>
                <label htmlFor="android-concurrency">最大设备并发</label>
                <small>超出额度进入可取消队列</small>
              </div>
              <select
                id="android-concurrency"
                value={settings.concurrency}
                onChange={(event) => setSettings({ ...settings, concurrency: event.target.value })}
              >
                {["1", "2", "3"].map((value) => (
                  <option key={value} value={value}>
                    {value} 台
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.settingRow}>
              <div>
                <label htmlFor="android-idle">暂停状态保留</label>
                <small>保留登录与界面，出网仍会阻断</small>
              </div>
              <select
                id="android-idle"
                value={settings.idle}
                onChange={(event) => setSettings({ ...settings, idle: event.target.value })}
              >
                {["5", "15", "30"].map((value) => (
                  <option key={value} value={value}>
                    {value} 分钟
                  </option>
                ))}
              </select>
            </div>
          </section>
          <section className={styles.settingsCard}>
            <h2>
              <MonitorPlay size={17} />
              画面与采集
            </h2>
            <p>观看、设备操作与网络采集使用独立状态。</p>
            <div className={styles.settingRow}>
              <div>
                <label htmlFor="android-quality">默认画质</label>
                <small>后台分析不依赖页面保持打开</small>
              </div>
              <select
                id="android-quality"
                value={settings.quality}
                onChange={(event) => setSettings({ ...settings, quality: event.target.value })}
              >
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
              </select>
            </div>
            <div className={styles.settingRow}>
              <div>
                <label htmlFor="android-capture">默认开启流量采集</label>
                <small>关闭采集仍遵守任务网络通道</small>
              </div>
              <input
                id="android-capture"
                type="checkbox"
                className="size-4 accent-emerald-700"
                checked={settings.capture}
                onChange={(event) => setSettings({ ...settings, capture: event.target.checked })}
              />
            </div>
            <div className={styles.settingsPlaceholder}>
              <Wifi size={16} />
              <span>网关与 TURN 地址将在节点接入后配置；当前不建立串流连接。</span>
            </div>
          </section>
          <section className={styles.settingsCard}>
            <h2>
              <ShieldCheck size={17} />
              沿用任务边界
            </h2>
            <p>设备、流量和证据归属于当前任务。人工接管时控制权唯一；任务停止后回收运行资源并保留已有证据。</p>
          </section>
        </div>
      </div>
    </div>
  );
}

export function AndroidSettings() { return MOCK ? <AndroidSettingsDemo/> : <AndroidSettingsLive/>; }
