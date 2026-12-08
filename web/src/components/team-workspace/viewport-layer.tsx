"use client";

import * as React from "react";
import { createPortal } from "react-dom";

/** Move one portal host past page stacking contexts without remounting its children. */
export function ViewportLayer({ expanded, layerClassName, children }: {
  expanded: boolean;
  layerClassName: string;
  children: React.ReactNode;
}) {
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const [host, setHost] = React.useState<HTMLDivElement | null>(null);
  const size = React.useRef({ width: 0, height: 0 });
  const resizeFrame = React.useRef<number | undefined>(undefined);

  React.useLayoutEffect(() => {
    const element = document.createElement("div");
    element.className = "task-viewport-layer";
    element.dataset.viewportLayer = "inline";
    element.style.display = "contents";
    anchorRef.current?.appendChild(element);
    setHost(element);
    return () => {
      if (resizeFrame.current !== undefined) cancelAnimationFrame(resizeFrame.current);
      element.remove();
    };
  }, []);

  React.useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!host || !anchor) return;
    const notifyResize = () => {
      if (resizeFrame.current !== undefined) cancelAnimationFrame(resizeFrame.current);
      resizeFrame.current = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    };
    if (!expanded) {
      const content = host.firstElementChild;
      const measure = () => {
        if (!content) return;
        const bounds = content.getBoundingClientRect();
        if (bounds.width > 0 && bounds.height > 0 && Number.isFinite(bounds.width) && Number.isFinite(bounds.height))
          size.current = { width: bounds.width, height: bounds.height };
      };
      measure();
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
      if (content) observer?.observe(content);
      notifyResize();
      return () => observer?.disconnect();
    }

    const focused = document.activeElement instanceof HTMLElement && host.contains(document.activeElement)
      ? document.activeElement : null;
    // Lock the actual task scroll pane, independently of Sheet's body scroll lock.
    const scrollOwner = anchor.closest<HTMLElement>(".task-page-content");
    const overflow = scrollOwner?.style.overflow ?? "";
    const overflowPriority = scrollOwner?.style.getPropertyPriority("overflow") ?? "";
    anchor.style.display = "block";
    anchor.style.width = size.current.width ? `${size.current.width}px` : "100%";
    anchor.style.maxWidth = "100%";
    anchor.style.height = `${size.current.height}px`;
    host.className = `task-viewport-layer ${layerClassName}`;
    host.dataset.viewportLayer = "expanded";
    document.body.appendChild(host);
    if (scrollOwner) scrollOwner.style.overflow = "hidden";
    // Reparenting can blur a focused control even though its DOM node survives.
    focused?.focus({ preventScroll: true });
    notifyResize();

    return () => {
      if (anchor.isConnected) anchor.appendChild(host);
      else host.remove();
      host.className = "task-viewport-layer";
      host.dataset.viewportLayer = "inline";
      anchor.style.cssText = "display:contents";
      if (scrollOwner) {
        if (overflow) scrollOwner.style.setProperty("overflow", overflow, overflowPriority);
        else scrollOwner.style.removeProperty("overflow");
      }
      if (focused?.isConnected) focused.focus({ preventScroll: true });
      notifyResize();
    };
  }, [expanded, host, layerClassName]);

  return <div ref={anchorRef} className="task-viewport-slot" style={{ display: "contents" }}>
    {host && createPortal(children, host)}
  </div>;
}
