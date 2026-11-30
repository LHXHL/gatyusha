"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { androidPaths } from "./android-navigation";

export function AndroidLegacyRedirect({ view }: { view: keyof typeof androidPaths }) {
  const router = useRouter();
  const params = useSearchParams();
  const query = params.toString();
  const href = `${androidPaths[view]}${query ? `?${query}` : ""}`;
  useEffect(() => {
    router.replace(href);
  }, [router, href]);
  return <Link href={href}>正在前往安卓工作区…</Link>;
}
