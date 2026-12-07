"use client";

import * as React from "react";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useTaskSectionActive } from "./task-section";
import "./task-records.css";

const query = "(max-width: 980px)";
function subscribe(listener: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const snapshot = () => window.matchMedia(query).matches;
const serverSnapshot = () => false;

/** Render one detail tree: desktop inspector or a focus-trapped mobile sheet. */
export function TaskRecordDetail({ open, title, description, onClose, children }: {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  "use no memo";
  useUILanguage();
  const active = useTaskSectionActive();
  const narrow = React.useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  if (narrow) return <Sheet open={open && active} onOpenChange={(value) => { if (!value) onClose(); }}>
    <SheetContent className="task-record-detail-sheet w-full! max-w-none!">
      <SheetHeader>
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription className={description ? undefined : "sr-only"}>{description || tr("记录详情")}</SheetDescription>
      </SheetHeader>
      <div className="task-record-detail-body">{children}</div>
    </SheetContent>
  </Sheet>;
  return <aside className="task-record-inspector" aria-label={title}>
    {open ? <>
      <header className="task-record-inspector-header"><div><h3>{title}</h3>{description && <p>{description}</p>}</div><button type="button" onClick={onClose}>{tr("关闭详情")}</button></header>
      <div className="task-record-detail-body">{children}</div>
    </> : <div className="task-record-inspector-empty"><span>{tr("记录详情")}</span><p>{tr("选择一条记录，查看完整内容与关联信息。")}</p></div>}
  </aside>;
}
