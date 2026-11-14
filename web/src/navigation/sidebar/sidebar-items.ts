import {
  Activity,
  Archive,
  BellRing,
  Bot,
  Binary,
  BookOpen,
  Boxes,
  BrainCircuit,
  Cable,
  ChartNoAxesCombined,
  ClipboardCheck,
  Compass,
  FileClock,
  Fingerprint,
  FolderKanban,
  Gauge,
  type LucideIcon,
  Network,
  Palette,
  UserRound,
  RadioTower,
  Settings2,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Wrench,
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
      { id: "business-models", title: "业务建模", url: "/function/business-models", icon: Boxes },
      { id: "findings", title: "发现", url: "/function/findings", icon: ShieldCheck },
      { id: "traffic", title: "流量", url: "/function/traffic", icon: RadioTower },
      { id: "commands", title: "工具", url: "/function/commands", icon: TerminalSquare },
      { id: "llm-records", title: "大模型Trace", url: "/function/llm-records", icon: Activity },
      { id: "assets", title: "资产", url: "/function/assets", icon: Network },
      { id: "workspace", title: "工作空间", url: "/function/workspace", icon: Archive },
    ],
  },
];

export const settingsItems: NavGroup[] = [
  {
    id: 2,
    items: [
      { id: "appearance", title: "外观", url: "/system/appearance", icon: Palette },
      { id: "account", title: "账户", url: "/system/account", icon: UserRound },
    ],
  },
  {
    id: 3,
    items: [
      { id: "llm", title: "LLM", url: "/system/llm", icon: BrainCircuit },
      { id: "agents", title: "Agent", url: "/system/agents", icon: Bot },
      { id: "mcp", title: "MCP", url: "/system/mcp", icon: Cable },
      { id: "skills", title: "Skill", url: "/system/skills", icon: Sparkles },
      { id: "extensions", title: "可选扩展", url: "/system/extensions", icon: Boxes },
      { id: "reverse", title: "逆向与代码分析", url: "/system/reverse", icon: Binary },
      { id: "tools", title: "工具配置", url: "/system/tools", icon: Wrench },
      { id: "pocs", title: "PoC 知识库", url: "/system/pocs", icon: BookOpen },
      { id: "fingerprints", title: "指纹管理", url: "/system/fingerprints", icon: Fingerprint },
    ],
  },
  {
    id: 4,
    items: [
      { id: "notify", title: "通知", url: "/system/notify", icon: BellRing },
      { id: "intercept", title: "拦截规则", url: "/system/intercept", icon: ChartNoAxesCombined },
      { id: "asset-intercept", title: "资产拦截", url: "/system/intercept/assets", icon: ShieldCheck },
      { id: "approvals", title: "审批记录", url: "/system/intercept/approvals", icon: ClipboardCheck },
      { id: "logs", title: "日志", url: "/system/logs", icon: FileClock },
      { id: "settings", title: "系统配置", url: "/system/settings", icon: Settings2 },
    ],
  },
];
