"use client";

import {
  ArrowLeft,
  BatteryFull,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronRight,
  CircleUserRound,
  Clock3,
  FileCheck2,
  FileText,
  Fingerprint,
  House,
  LayoutGrid,
  ListChecks,
  ScanLine,
  Search,
  ShieldCheck,
  Signal,
  Sparkles,
  Wallet,
  Wifi,
} from "lucide-react";

import styles from "./android-workspace.module.css";
import type { Scene } from "./demo-data";

interface PhoneProps {
  scene: Scene;
  interactive: boolean;
  disconnected?: boolean;
  onNavigate: (scene: Scene) => void;
}

export function AndroidPhone({ scene, interactive, disconnected = false, onNavigate }: PhoneProps) {
  const go = (next: Scene) => {
    if (interactive) onNavigate(next);
  };
  return (
    <section className={styles.phone} data-interactive={interactive} aria-label="栖云办公应用演示画面">
      <div className={styles.phoneCamera} />
      <div className={styles.phoneScreen}>
        <div className={styles.phoneStatus}>
          <span>14:35</span>
          <span>
            <Signal size={11} />
            <Wifi size={12} />
            <BatteryFull size={17} />
          </span>
        </div>
        {scene === "workspace" && (
          <>
            <div className={styles.appHero}>
              <div className={styles.appBrand}>
                <span>
                  <span className={styles.brandGlyph}>栖</span>栖云办公
                </span>
                <Bell size={17} />
              </div>
              <p className={styles.appGreeting}>
                下午好，陈晓 <span>☀</span>
              </p>
              <p className={styles.appSubheading}>让每一份工作，有条不紊。</p>
              <div className={styles.appSummary}>
                <div>
                  <strong>03</strong>
                  <span>待办事项</span>
                </div>
                <div>
                  <strong>12</strong>
                  <span>本周已完成</span>
                </div>
                <div>
                  <strong>02</strong>
                  <span>最新通知</span>
                </div>
              </div>
            </div>
            <div className={styles.appBody}>
              <div className={styles.quickActions}>
                {[
                  { icon: FileCheck2, label: "审批", scene: "approvals" },
                  { icon: Wallet, label: "报销", scene: "detail" },
                  { icon: CalendarDays, label: "日程", scene: "approvals" },
                  { icon: LayoutGrid, label: "全部", scene: "profile" },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={!interactive}
                    onClick={() => go(item.scene as Scene)}
                  >
                    <span>
                      <item.icon size={21} />
                    </span>
                    {item.label}
                  </button>
                ))}
              </div>
              <div className={styles.appSectionTitle}>
                <strong>
                  我的待办 <span>3</span>
                </strong>
                <button type="button" disabled={!interactive} onClick={() => go("approvals")}>
                  全部 <ChevronRight size={12} />
                </button>
              </div>
              <button type="button" className={styles.expenseCard} disabled={!interactive} onClick={() => go("detail")}>
                <div className={styles.expenseTop}>
                  <span>
                    <FileText size={15} />
                    差旅报销
                  </span>
                  <small>审批中</small>
                </div>
                <strong>
                  ¥ 1,280<span>.00</span>
                </strong>
                <p>上海客户拜访 · 交通及住宿</p>
                <div className={styles.expenseBottom}>
                  <span>
                    <span className={styles.tinyAvatar}>陈</span>陈晓 · 今天 10:24
                  </span>
                  <ChevronRight size={15} />
                </div>
              </button>
              <div className={styles.noticeCard}>
                <span className={styles.noticeIcon}>
                  <Bell size={16} />
                </span>
                <div>
                  <strong>团队公告</strong>
                  <p>十一月团队协作指南已更新</p>
                </div>
                <ChevronRight size={14} />
              </div>
            </div>
          </>
        )}
        {scene === "approvals" && (
          <>
            <div className={styles.innerAppHeader}>
              <button type="button" disabled={!interactive} onClick={() => go("workspace")} aria-label="返回工作台">
                <ArrowLeft size={18} />
              </button>
              <strong>待办审批</strong>
              <Search size={17} />
            </div>
            <div className={styles.appFilter}>
              <strong>
                待处理 <span>3</span>
              </strong>
              <span>已处理</span>
              <span>我发起的</span>
            </div>
            <div className={styles.appBody}>
              <p className={styles.appDate}>今天，11 月 11 日</p>
              {[
                { title: "差旅报销", desc: "上海客户拜访 · 交通及住宿", icon: Wallet, number: "¥ 1,280.00" },
                { title: "采购申请", desc: "研发设备及办公配件", icon: BriefcaseBusiness, number: "¥ 680.00" },
                { title: "请假申请", desc: "年假 · 11月15日", icon: CalendarDays, number: "1 天" },
              ].map((item) => (
                <button
                  key={item.title}
                  type="button"
                  className={styles.approvalCard}
                  disabled={!interactive}
                  onClick={() => go("detail")}
                >
                  <span className={styles.approvalIcon}>
                    <item.icon size={18} />
                  </span>
                  <div>
                    <strong>{item.title}</strong>
                    <p>{item.desc}</p>
                    <b>{item.number}</b>
                  </div>
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
          </>
        )}
        {scene === "detail" && (
          <>
            <div className={styles.innerAppHeader}>
              <button type="button" disabled={!interactive} onClick={() => go("approvals")} aria-label="返回审批列表">
                <ArrowLeft size={18} />
              </button>
              <strong>报销详情</strong>
              <FileText size={17} />
            </div>
            <div className={styles.detailHero}>
              <span>
                <Clock3 size={17} /> 审批中
              </span>
              <h3>差旅报销</h3>
              <strong>¥ 1,280.00</strong>
              <p>申请编号 EXP-1024</p>
            </div>
            <div className={styles.appBody}>
              <div className={styles.detailFields}>
                {[
                  ["申请人", "陈晓"],
                  ["所属部门", "产品研发部"],
                  ["报销类型", "差旅费用"],
                  ["事由", "上海客户拜访"],
                  ["提交时间", "11-11 10:24"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <div className={styles.approvalProgress}>
                <strong>审批流程</strong>
                <p>
                  <span>
                    <Check size={11} />
                  </span>
                  陈晓提交申请 <small>10:24</small>
                </p>
                <p>
                  <span>
                    <Clock3 size={11} />
                  </span>
                  部门负责人审批中
                </p>
              </div>
            </div>
          </>
        )}
        {scene === "profile" && (
          <>
            <div className={styles.profileHero}>
              <div className={styles.profileAvatar}>陈</div>
              <h3>陈晓</h3>
              <p>产品研发部 · 普通成员</p>
              <span>
                <ShieldCheck size={12} /> 企业身份已认证
              </span>
            </div>
            <div className={styles.appBody}>
              <div className={styles.detailFields}>
                {[
                  { label: "个人资料", value: "demo-user-1024", icon: CircleUserRound },
                  { label: "账户安全", value: "已开启", icon: Fingerprint },
                  { label: "我的申请", value: "12 条", icon: ListChecks },
                ].map((item) => (
                  <div key={item.label}>
                    <span>
                      <item.icon size={15} />
                      {item.label}
                    </span>
                    <strong>{item.value}</strong>
                  </div>
                ))}
              </div>
              <div className={styles.appDemoNote}>
                <Sparkles size={15} />
                <p>当前内容仅用于安卓调试界面演示。</p>
              </div>
            </div>
          </>
        )}
        <div className={styles.appBottomNav}>
          {[
            { id: "workspace", icon: House, label: "工作台" },
            { id: "approvals", icon: ListChecks, label: "审批" },
            { id: "profile", icon: CircleUserRound, label: "我的" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={!interactive}
              data-active={scene === item.id || (item.id === "approvals" && scene === "detail")}
              onClick={() => go(item.id as Scene)}
            >
              <item.icon size={18} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <div className={styles.androidGesture}>
          <span />
        </div>
        {disconnected && (
          <div className={styles.phonePaused}>
            <ScanLine size={28} />
            <strong>画面已暂停</strong>
            <span>演示设备保留当前页面</span>
          </div>
        )}
      </div>
      <span className={styles.phoneSideButton} />
    </section>
  );
}
