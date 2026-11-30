import {
  Activity,
  Archive,
  Binary,
  BookOpen,
  Boxes,
  BrainCircuit,
  BookMarked,
  Cable,
  ClipboardCheck,
  Compass,
  Cpu,
  FileClock,
  Fingerprint,
  Gauge,
  FolderKanban,
  type LucideIcon,
  Network,
  Palette,
  UserRound,
  RadioTower,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TerminalSquare,
  Wrench,
  UsersRound,
  CircleHelp,
  BellRing,
} from "lucide-react";
export type NavBadge = "new" | "soon";
export interface NavSubItem {
  id: string;
  title: string;
  url: string;
  icon?: LucideIcon;
  badge?: NavBadge;
  disabled?: boolean;
  newTab?: boolean;
}
interface NavItemBase {
  id: string;
  title: string;
  icon?: LucideIcon;
  badge?: NavBadge;
  disabled?: boolean;
  newTab?: boolean;
}
export interface NavMainLinkItem extends NavItemBase {
  url: string;
  subItems?: never;
}
export interface NavMainParentItem extends NavItemBase {
  subItems: NavSubItem[];
}
export type NavMainItem = NavMainLinkItem | NavMainParentItem;
export interface NavGroup {
  id: number;
  label?: string;
  items: NavMainItem[];
}
export const workbenchItems: NavGroup[] = [
  {
    id: 1,
    items: [
      { id: "dashboard", title: "仪表盘", url: "/dashboard", icon: Gauge },
      { id: "chat", title: "对话", url: "/chat", icon: Compass },
      { id: "tasks", title: "任务", url: "/function/tasks", icon: FolderKanban },
      { id: "findings", title: "发现", url: "/function/findings", icon: ShieldCheck },
      { id: "business-models", title: "业务建模", url: "/function/business-models", icon: Boxes },
    ],
  },
];
export const settingsItems: NavGroup[] = [
  {
    id: 2,
    label: "数字员工与能力",
    items: [
      { id: "extensions", title: "可选扩展", url: "/system/extensions", icon: Boxes },
      { id: "agents", title: "数字员工", url: "/system/agents", icon: UsersRound },
      { id: "llm", title: "模型", url: "/system/llm", icon: BrainCircuit },
      { id: "skills", title: "技能", url: "/system/skills", icon: Sparkles },
      { id: "mcp", title: "MCP", url: "/system/mcp", icon: Cable },
      { id: "tools", title: "工具配置", url: "/system/tools", icon: Wrench },
      { id: "commands", title: "工具运行", url: "/function/commands", icon: TerminalSquare },
      { id: "reverse", title: "逆向与代码分析", url: "/system/reverse", icon: Binary },
    ],
  },
  {
    id: 3,
    label: "知识与资源",
    items: [
      { id: "pocs", title: "PoC 知识库", url: "/system/pocs", icon: BookOpen },
      { id: "fingerprints", title: "指纹库", url: "/system/fingerprints", icon: Fingerprint },
      { id: "experiences", title: "经验库", url: "/system/experiences", icon: BookMarked },
    ],
  },
  {
    id: 4,
    label: "运行管理",
    items: [
      { id: "traffic", title: "全局流量", url: "/function/traffic", icon: RadioTower },
      { id: "workspace", title: "工作空间", url: "/function/workspace", icon: Archive },
      { id: "llm-records", title: "模型调用记录", url: "/function/llm-records", icon: Activity },
      { id: "approvals", title: "审批记录", url: "/system/intercept/approvals", icon: ClipboardCheck },
      { id: "logs", title: "日志", url: "/system/logs", icon: FileClock },
    ],
  },
  {
    id: 5,
    label: "系统管理",
    items: [
      {
        id: "devices",
        title: "设备管理",
        icon: Cpu,
        subItems: [
          { id: "windows-devices", title: "Windows 设备", url: "/system/devices/windows", icon: Cpu },
          { id: "android-devices", title: "安卓设备", url: "/system/devices/android", icon: Smartphone },
        ],
      },
      { id: "notify", title: "通知渠道", url: "/system/notify", icon: BellRing },
      { id: "intercept", title: "执行规则", url: "/system/intercept", icon: ShieldCheck },
      { id: "asset-intercept", title: "资产拦截", url: "/system/intercept/assets", icon: ShieldCheck },
      { id: "settings", title: "系统配置", url: "/system/settings", icon: Settings2 },
      { id: "appearance", title: "交互与外观", url: "/system/appearance", icon: Palette },
      { id: "account", title: "账户", url: "/system/account", icon: UserRound },
      { id: "telemetry", title: "数据回传", url: "/system/telemetry", icon: RadioTower },
      { id: "help", title: "使用说明", url: "/help", icon: CircleHelp },
    ],
  },
];
const managedRoutes = settingsItems.flatMap((group) =>
  group.items.flatMap((item) =>
    "subItems" in item && item.subItems ? item.subItems.map((sub) => sub.url) : "url" in item ? [item.url] : [],
  ),
);
export function isSettingsRoute(path: string) {
  const normalized = path.replace(/\/+$/, "");
  return (
    normalized.startsWith("/system/") ||
    managedRoutes.some((route) => normalized === route || normalized.startsWith(route + "/"))
  );
}
