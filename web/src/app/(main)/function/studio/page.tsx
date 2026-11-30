"use client";
import {useEffect} from "react";
import {useRouter} from "next/navigation";
export default function Page(){
 const router=useRouter();
 useEffect(()=>{router.replace("/system/agents/");},[router]);
 return <p className="p-6 text-sm text-muted-foreground" role="status">正在打开数字员工…</p>;
}
