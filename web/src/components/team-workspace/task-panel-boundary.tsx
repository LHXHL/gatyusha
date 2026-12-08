"use client";

import * as React from "react";
import { tr } from "@/lib/i18n/core";

/** Keep task navigation and sibling editors available after a local render failure. */
export class TaskPanelBoundary extends React.Component<{
  children: React.ReactNode;
  message: string;
}, { failed: boolean; revision: number }> {
  state = { failed: false, revision: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error("[task-panel] render failed", error); }
  render() {
    if (this.state.failed) return <div role="alert" className="task-page-notice flex items-center gap-3">
      <span>{this.props.message}</span>
      <button type="button" className="text-primary" onClick={() => this.setState(state => ({ failed: false, revision: state.revision + 1 }))}>{tr("重试")}</button>
    </div>;
    return <React.Fragment key={this.state.revision}>{this.props.children}</React.Fragment>;
  }
}
