"use client";

import * as React from "react";

/** Do not initialize a canvas from the zero-size box of a retained hidden tab. */
export function useTaskViewport<T extends HTMLElement>(active: boolean) {
  const ref = React.useRef<T>(null);
  const [box, setBox] = React.useState({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element) {
      setBox(previous => previous.width || previous.height ? { width: 0, height: 0 } : previous);
      return;
    }
    let frame: number | undefined;
    const measure = () => {
      frame = undefined;
      const bounds = element.getBoundingClientRect();
      const visible = document.visibilityState !== "hidden" && bounds.width > 0 && bounds.height > 0;
      const width = visible && Number.isFinite(bounds.width) ? Math.round(bounds.width) : 0;
      const height = visible && Number.isFinite(bounds.height) ? Math.round(bounds.height) : 0;
      setBox(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    const schedule = () => { if (frame === undefined) frame = requestAnimationFrame(measure); };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(element);
    window.addEventListener("resize", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      observer?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active]);
  return { ref, width: box.width, height: box.height, ready: active && box.width > 0 && box.height > 0 };
}
