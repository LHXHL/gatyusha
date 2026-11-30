"use client";
import * as React from "react";
const Inspector = React.createContext<HTMLElement | null>(null);
export function useFindingInspector() {
  return React.useContext(Inspector);
}
export function FindingBrowser({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [slot, setSlot] = React.useState<HTMLElement | null>(null);
  return (
    <Inspector.Provider value={slot}>
      <div className={"finding-browser" + (open ? " has-inspector" : "")}>
        <div className="finding-browser-main">{children}</div>
        <aside ref={setSlot} className="finding-inspector" aria-label="发现审阅" hidden={!open} />
      </div>
    </Inspector.Provider>
  );
}
