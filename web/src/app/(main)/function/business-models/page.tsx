"use client";
import * as React from "react";

import { useSearchParams } from "next/navigation";

import { BusinessAssetsWorkspace } from "@/components/business-assets";

function ModelingPage() {
  const params = useSearchParams();
  return <BusinessAssetsWorkspace initialId={params.get("id") ?? undefined} />;
}
export default function Page() {
  return (
    <React.Suspense fallback={<div className="p-6 text-muted-foreground text-sm">正在加载业务建模…</div>}>
      <ModelingPage />
    </React.Suspense>
  );
}
