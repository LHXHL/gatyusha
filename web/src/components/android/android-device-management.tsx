"use client";

import {MOCK} from "@/lib/mock/enabled";
import {AndroidDevicesLive} from "./android-live";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Box,
  Check,
  CheckCircle2,
  ChevronRight,
  Info,
  MonitorSmartphone,
  Plus,
  Search,
  Smartphone,
  Unplug,
  Usb,
  Wifi,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import { useDeviceInventory, virtualProfiles } from "./device-inventory";
import { androidHref } from "./android-navigation";
import { useRetainedDemoState } from "./use-retained-demo-state";
import styles from "./android-device-management.module.css";

const statusLabels = { available: "可用", busy: "使用中", offline: "离线" };
const statusHints = { available: "可直接选用", busy: "任务占用中", offline: "等待连接" };
const connectionHints = { platform: "平台托管", usb: "USB 连接", wifi: "无线连接" };
const connectionLabels = { platform: "平台运行节点", usb: "USB · 电脑连接器", wifi: "无线 · 电脑连接器" };
type Filter = "all" | "virtual" | "phone";

function previewId(kind: "virtual" | "phone") {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function AndroidDeviceManagementDemo() {
  const params = useSearchParams();
  const taskId = params.get("task") ?? undefined;
  const { devices, selectedId, selectDevice, addDevice, updateDevice, removeDevice } = useDeviceInventory();
  const scope = `device-list:${taskId ?? "standalone"}`;
  const [filter, setFilter] = useRetainedDemoState<Filter>(scope, "filter", "all");
  const [search, setSearch] = useRetainedDemoState(scope, "search", "");
  const [status, setStatus] = useRetainedDemoState(scope, "status", "all");
  const [dialog, setDialog] = React.useState<"virtual" | "phone" | null>(null);
  const [detailId, setDetailId] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [profileId, setProfileId] = React.useState("aosp14");
  const [connection, setConnection] = React.useState<"usb" | "wifi">("usb");
  const [discovered, setDiscovered] = React.useState(false);
  const selected = devices.find((d) => d.id === selectedId);
  const selectedAvailable = selected?.status === "available";
  const detail = devices.find((d) => d.id === detailId);
  const virtual = devices.filter((d) => d.kind === "virtual");
  const phones = devices.filter((d) => d.kind === "phone");
  const available = devices.filter((d) => d.status === "available").length;
  const sourceCounts = { all: devices.length, virtual: virtual.length, phone: phones.length };
  const visibleDevices = devices.filter(
    (d) =>
      (filter === "all" || d.kind === filter) &&
      (status === "all" || d.status === status) &&
      `${d.name} ${d.model} ${d.android} ${d.abi}`.toLowerCase().includes(search.trim().toLowerCase()),
  );

  function openDialog(kind: "virtual" | "phone") {
    setName("");
    setProfileId("aosp14");
    setConnection("usb");
    setDiscovered(false);
    setDialog(kind);
  }

  function createVirtual(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const profile = virtualProfiles.find((p) => p.id === profileId) ?? virtualProfiles[0];
    const id = previewId("virtual");
    addDevice({
      ...profile,
      id,
      name: name.trim(),
      kind: "virtual",
      status: "available",
      connection: "platform",
      owner: "我的虚拟设备",
      serial: `demo-${id.slice(-8)}`,
    });
    selectDevice(id);
    setDialog(null);
    setFilter("all");
    setSearch("");
    setStatus("all");
    toast.success("已创建并选择演示虚拟设备");
  }

  function connectPhone() {
    if (!name.trim() || !discovered) return;
    const id = previewId("phone");
    addDevice({
      id,
      name: name.trim(),
      kind: "phone",
      model: "Pixel 7 · 示例手机",
      android: "14",
      abi: "arm64-v8a",
      status: "available",
      connection,
      owner: "我的设备",
      serial: `demo-${id.slice(-8)}`,
      root: false,
      frida: false,
      capture: false,
    });
    setDialog(null);
    setFilter("all");
    setSearch("");
    setStatus("all");
    toast.success("演示手机已加入列表，可在设备管理中设为使用设备");
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <span className={styles.headingIcon}>
            <Smartphone size={23} />
          </span>
          <div>
            <h1>安卓设备管理</h1>
            <p>管理虚拟环境与自有手机，在这里设置 Worker 固定使用的测试设备。</p>
          </div>
        </div>
        <div className={styles.actions}>
          <Button variant="outline" onClick={() => openDialog("phone")}>
            <Usb size={14} />
            接入安卓手机
          </Button>
          <Button onClick={() => openDialog("virtual")}>
            <Plus size={14} />
            创建虚拟设备
          </Button>
        </div>
      </header>

      <div className={styles.layout}>
        <section className={styles.inventory} aria-label="安卓设备列表">
          <div className={styles.inventoryHeading}>
            <div>
              <h2>
                设备列表 <span>{devices.length}</span>
              </h2>
              <p>
                <i />
                {available} 台可用<span>·</span>
                {devices.filter((d) => d.status === "busy").length} 台使用中<span>·</span>
                {devices.filter((d) => d.status === "offline").length} 台离线
              </p>
            </div>
            <span className={styles.previewBadge}>
              <span />
              界面预览
            </span>
          </div>
          <fieldset className={styles.filters} aria-label="设备来源筛选">
            {(
              [
                { id: "all", label: "全部设备" },
                { id: "virtual", label: "平台虚拟设备" },
                { id: "phone", label: "我的安卓手机" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                data-active={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
                <span>{sourceCounts[item.id]}</span>
              </button>
            ))}
          </fieldset>
          <div className={styles.toolbar}>
            <div className={styles.search}>
              <Search size={15} />
              <input
                aria-label="搜索设备"
                placeholder="搜索设备名称或型号"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} aria-label="清除设备搜索">
                  <X size={13} />
                </button>
              )}
            </div>
            <select aria-label="设备状态筛选" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="all">全部状态</option>
              <option value="available">可用</option>
              <option value="busy">使用中</option>
              <option value="offline">离线</option>
            </select>
          </div>
          <div className={styles.deviceList} role="radiogroup" aria-label="用于测试的安卓设备">
            <table className={styles.deviceTable}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">选择</span>
                  </th>
                  <th scope="col">设备</th>
                  <th scope="col">来源</th>
                  <th scope="col">系统 / 架构</th>
                  <th scope="col">状态</th>
                  <th scope="col">
                    <span className="sr-only">管理设备</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleDevices.map((device) => (
                  <tr
                    key={device.id}
                    data-selected={selectedId === device.id}
                    data-offline={device.status === "offline"}
                  >
                    <td className={styles.selectCell}>
                      <label className={styles.radioLabel}>
                        <input
                          id={`device-option-${device.id}`}
                          className={styles.deviceRadio}
                          name="android-test-device"
                          type="radio"
                          aria-label={`选择 ${device.name}`}
                          checked={selectedId === device.id}
                          disabled={device.status !== "available"}
                          onChange={() => selectDevice(device.id)}
                        />
                      </label>
                    </td>
                    <td>
                      <label
                        htmlFor={`device-option-${device.id}`}
                        className={styles.deviceIdentity}
                        data-disabled={device.status !== "available"}
                      >
                        <span className={styles.deviceIcon} data-phone={device.kind === "phone"}>
                          {device.kind === "virtual" ? <MonitorSmartphone size={21} /> : <Smartphone size={21} />}
                        </span>
                        <span>
                          <strong>{device.name}</strong>
                          <small>
                            {device.model}
                            <span>·</span>
                            {device.root ? "Root" : "无 Root"}
                          </small>
                        </span>
                      </label>
                    </td>
                    <td className={styles.sourceCell}>
                      <span className={styles.sourceBadge}>
                        {device.kind === "virtual" ? <Box size={12} /> : <Usb size={12} />}
                        {device.kind === "virtual" ? "平台虚拟" : "自有手机"}
                      </span>
                      <small>{connectionHints[device.connection]}</small>
                    </td>
                    <td className={styles.systemCell}>
                      <span>Android {device.android}</span>
                      <small>{device.abi}</small>
                    </td>
                    <td className={styles.statusCell}>
                      <span className={styles.deviceStatus} data-status={device.status}>
                        <i />
                        {statusLabels[device.status]}
                      </span>
                      <small>{statusHints[device.status]}</small>
                    </td>
                    <td className={styles.moreCell}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${device.name} 设备详情`}
                        onClick={() => setDetailId(device.id)}
                      >
                        <ChevronRight size={16} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visibleDevices.length === 0 && (
            <div className={styles.empty}>
              <Search size={25} />
              <h3>没有符合条件的设备</h3>
              <p>调整搜索或筛选条件后再试。</p>
              <Button
                variant="outline"
                onClick={() => {
                  setFilter("all");
                  setStatus("all");
                  setSearch("");
                }}
              >
                清除筛选
              </Button>
            </div>
          )}
          <div className={styles.listFooter}>
            <span>显示 {visibleDevices.length} 台设备</span>
            <span>设备配置仅在此处修改，Worker 按配置使用</span>
          </div>
          <div className={styles.previewNotice}>
            <Info size={14} />
            <span>当前为交互预览，设备与连接状态均为演示数据，尚未接入真实设备。</span>
          </div>
        </section>

        <section className={styles.selectionPanel} aria-label="已选测试设备" data-selected={Boolean(selected)}>
          <div className={styles.panelHeading}>
            <h2>Worker 使用设备</h2>
            <span>{selected ? statusLabels[selected.status] : "待配置"}</span>
          </div>
          {selected ? (
            <>
              <div className={styles.selectedHero}>
                <span className={styles.selectedSource}>
                  {selected.kind === "virtual" ? <Box size={12} /> : <Smartphone size={12} />}
                  {selected.kind === "virtual" ? "平台虚拟设备" : "自有安卓手机"}
                </span>
                <div className={styles.phonePreview} aria-hidden="true">
                  <span className={styles.phoneCamera} />
                  <div>
                    <Smartphone size={25} />
                    <strong>{selected.android}</strong>
                    <span>ANDROID</span>
                  </div>
                  <span className={styles.phoneGesture} />
                </div>
                <h3>{selected.name}</h3>
                <p>{selected.model}</p>
              </div>
              <dl className={styles.selectedSpecs}>
                {[
                  ["系统版本", `Android ${selected.android}`],
                  ["CPU 架构", selected.abi],
                  ["连接方式", connectionLabels[selected.connection]],
                  ["Root 权限", selected.root ? "已支持" : "未开启"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className={styles.selectedCapabilities}>
                <h3>可用能力</h3>
                <div>
                  {[
                    { name: "界面操作", supported: true },
                    { name: "设备日志", supported: true },
                    { name: "Frida 插桩", supported: selected.frida },
                    { name: "流量采集", supported: selected.capture },
                  ].map((item) => (
                    <span key={item.name} data-supported={item.supported}>
                      {item.supported ? <Check size={13} /> : <X size={13} />}
                      {item.name}
                    </span>
                  ))}
                </div>
              </div>
              <p className={styles.bindingNote}>Worker 固定使用此设备；不可用时等待恢复，不会自动替换。</p>
              <div className={styles.selectionActions}>
                {selectedAvailable ? (
                  <Button size="lg" asChild>
                    <Link href={androidHref("debug", { taskId })}>
                      查看设备调试
                      <ArrowRight size={15} />
                    </Link>
                  </Button>
                ) : (
                  <Button size="lg" disabled>
                    设备暂不可用
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => selectDevice(null)}>
                  清除设备配置
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className={styles.selectionEmpty}>
                <span className={styles.emptyDevice}>
                  <Smartphone size={34} />
                  <span>
                    <Plus size={12} />
                  </span>
                </span>
                <h3>{selectedId ? "原设备已移除" : "设置 Worker 使用设备"}</h3>
                <p>在列表中选择平台虚拟设备或自有手机，Worker 将使用该设备。</p>
                <div>
                  <span>
                    <CheckCircle2 size={13} />
                    查看设备配置
                  </span>
                  <span>
                    <CheckCircle2 size={13} />
                    确认测试能力
                  </span>
                </div>
              </div>
              <div className={styles.selectionActions}>
                <Button size="lg" disabled>
                  查看设备调试
                  <ArrowRight size={15} />
                </Button>
                <p>从左侧列表选择一台可用设备</p>
              </div>
            </>
          )}
        </section>
      </div>

      <Dialog open={dialog === "virtual"} onOpenChange={() => setDialog(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>创建虚拟设备</DialogTitle>
            <DialogDescription>选择系统环境并命名，创建后即可在设备列表中选用。</DialogDescription>
          </DialogHeader>
          <form onSubmit={createVirtual} className={styles.form}>
            <label htmlFor="virtual-device-name">
              设备名称
              <Input
                id="virtual-device-name"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：我的 Android 14 测试环境"
                maxLength={60}
                required
              />
            </label>
            <label htmlFor="virtual-device-profile">
              系统环境
              <select id="virtual-device-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                {virtualProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    Android {p.android} · {p.model} · {p.abi}
                  </option>
                ))}
              </select>
            </label>
            <div className={styles.profileNote}>
              <Box size={20} />
              <div>
                <strong>平台托管分析环境</strong>
                <p>界面操作、设备日志、Root、Frida、流量采集</p>
              </div>
            </div>
            <p className={styles.formNote}>当前仅创建本机演示记录，不启动模拟器或分配服务器资源。</p>
            <div className={styles.formActions}>
              <Button type="button" variant="outline" onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button type="submit" disabled={!name.trim()}>
                创建并选择
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "phone"} onOpenChange={() => setDialog(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>接入我的安卓手机</DialogTitle>
            <DialogDescription>手机通过你电脑上的设备连接器接入，之后可在平台选择它进行测试。</DialogDescription>
          </DialogHeader>
          <div className={styles.form}>
            <fieldset className={styles.connectionMethods} aria-label="手机连接方式">
              {(
                [
                  { id: "usb", label: "USB 连接", icon: Usb },
                  { id: "wifi", label: "无线连接", icon: Wifi },
                ] as const
              ).map((method) => (
                <button
                  type="button"
                  key={method.id}
                  aria-pressed={connection === method.id}
                  data-active={connection === method.id}
                  onClick={() => {
                    setConnection(method.id);
                    setDiscovered(false);
                  }}
                >
                  <method.icon size={18} />
                  <strong>{method.label}</strong>
                  {connection === method.id && <Check size={14} />}
                </button>
              ))}
            </fieldset>
            <ol className={styles.steps}>
              <li>
                <span>1</span>
                <div>
                  <strong>在电脑运行设备连接器</strong>
                  <p>连接器负责将本地手机接入平台。当前连接器尚未交付，可以先体验下面的模拟接入流程。</p>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>{connection === "usb" ? "连接手机并确认调试授权" : "开启无线调试并配对"}</strong>
                  <p>
                    {connection === "usb"
                      ? "使用 USB 连接电脑和手机，开启 USB 调试，在手机上允许这台电脑进行调试。"
                      : "将手机与电脑连接到同一网络，开启无线调试，在连接器内完成配对。"}
                  </p>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>发现设备并加入列表</strong>
                  <p>实际接入后会读取手机型号、系统版本及可用的调试能力。</p>
                </div>
              </li>
            </ol>
            <label htmlFor="phone-device-name">
              设备名称
              <Input
                id="phone-device-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：我的安卓测试机"
                maxLength={60}
              />
            </label>
            {discovered ? (
              <div className={styles.discovered}>
                <Smartphone size={25} />
                <div>
                  <strong>Pixel 7 · 示例手机</strong>
                  <p>Android 14 · arm64-v8a · {connection === "usb" ? "USB" : "无线"}</p>
                  <small>模拟发现结果，未连接真实手机</small>
                </div>
                <CheckCircle2 size={19} />
              </div>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  setDiscovered(true);
                  if (!name.trim()) setName("我的安卓测试机");
                }}
              >
                <Search size={14} />
                模拟发现设备
              </Button>
            )}
            <div className={styles.formActions}>
              <Button variant="outline" onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button disabled={!discovered || !name.trim()} onClick={connectPhone}>
                加入演示设备列表
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detail)} onOpenChange={() => setDetailId(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail?.name}</DialogTitle>
            <DialogDescription>设备资料与可用能力 · 演示记录</DialogDescription>
          </DialogHeader>
          {detail && (
            <>
              <dl className={styles.details}>
                {[
                  ["设备来源", detail.kind === "virtual" ? "平台虚拟设备" : "我的安卓手机"],
                  ["设备状态", statusLabels[detail.status]],
                  ["型号 / 系统", `${detail.model} / Android ${detail.android}`],
                  ["CPU 架构", detail.abi],
                  ["连接方式", connectionLabels[detail.connection]],
                  ["所属", detail.owner],
                  ["设备标识", detail.serial],
                  ["Root / Frida", `${detail.root ? "支持" : "不支持"} / ${detail.frida ? "支持" : "不支持"}`],
                  ["当前任务", detail.task ?? "未分配"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {detail.status === "busy" && <p className={styles.formNote}>设备正在被其他任务使用，释放后才能选择。</p>}
              <div className={styles.detailActions}>
                {detail.status !== "busy" && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      removeDevice(detail.id);
                      setDetailId(null);
                      toast.success("已移除本机演示设备记录");
                    }}
                  >
                    移除演示设备
                  </Button>
                )}
                {detail.kind === "phone" && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      updateDevice(detail.id, { status: detail.status === "offline" ? "available" : "offline" });
                      toast.info("仅更新演示连接状态，未操作真实手机");
                    }}
                  >
                    {detail.status === "offline" ? (
                      <>
                        <Usb size={14} />
                        模拟重新连接
                      </>
                    ) : (
                      <>
                        <Unplug size={14} />
                        断开演示连接
                      </>
                    )}
                  </Button>
                )}
                {detail.status === "available" && (
                  <Button
                    onClick={() => {
                      selectDevice(detail.id);
                      setDetailId(null);
                    }}
                  >
                    选择此设备
                    <Check size={14} />
                  </Button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AndroidDeviceManagement() { return MOCK ? <AndroidDeviceManagementDemo/> : <AndroidDevicesLive/>; }
