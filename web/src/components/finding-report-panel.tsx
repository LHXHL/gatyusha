"use client";
import * as React from "react";
import Link from "next/link";
import {FileTextIcon,RefreshCwIcon,HistoryIcon,SquareIcon} from "lucide-react";
import {toast} from "sonner";
import {api} from "@/lib/api";
import type {Finding,FindingReportHistory} from "@/lib/types";
import {Badge} from "./ui/badge";
import {Button} from "./ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "./ui/dialog";
import {RecordSurface,SurfaceBody,SurfaceHeader,SurfaceTitle} from "./workbench-layout";
import {DocumentView} from "./document-view";
import {CopyButton} from "./copy-button";
export const reportStatusNames:Record<string,string>={basic:"待完善",pending:"等待生成",running:"生成中",completed:"已完成",needs_evidence:"待补证",failed:"生成失败",cancelled:"已取消"};
export function ReportStatusBadge({status}:{status?:string}){
 return <Badge variant="outline" className={"shrink-0 text-[10px] "+(status==="completed"?"text-emerald-500":status==="failed"||status==="needs_evidence"?"text-amber-500":"text-muted-foreground")}>{status==="running"&&<RefreshCwIcon className="mr-1 size-3 animate-spin"/>}报告{reportStatusNames[status??"basic"]??"待完善"}</Badge>;
}
export function FindingReportPanel({finding,onUpdated}:{finding:Finding;onUpdated:()=>void}){
 const [history,setHistory]=React.useState<FindingReportHistory|null>(null),[error,setError]=React.useState(""),[busy,setBusy]=React.useState(false),[versionsOpen,setVersionsOpen]=React.useState(false),[oldBody,setOldBody]=React.useState("");
 const onDone=React.useRef(onUpdated);onDone.current=onUpdated;const previous=React.useRef("");
 const load=React.useCallback(async()=>{try{const data=await api.findingReportHistory(finding.id);setHistory(data);setError("");const marker=data.jobs.map(j=>j.id+":"+j.state+":"+j.attempts).join("|");if(previous.current&&previous.current!==marker)onDone.current();previous.current=marker;}catch(e){setError((e as Error).message);}},[finding.id]);
 React.useEffect(()=>{previous.current="";void load();},[load]);
 const active=history?.jobs.some(j=>["pending","running"].includes(j.state));
 React.useEffect(()=>{if(!active)return;const timer=setInterval(()=>void load(),2500);return()=>clearInterval(timer);},[active,load]);
 const latest=history?.jobs[0],status=finding.report_status??"basic",draft=latest?.state==="needs_evidence"?latest.draft:"";
 const baseline=!!finding.report?.includes("基于已登记证据整理。影响范围");
 const body=draft||(!baseline?finding.report:"");
 const act=async(action:"retry"|"cancel")=>{setBusy(true);try{if(action==="retry")await api.retryFindingReport(finding.id);else await api.cancelFindingReport(finding.id);await load();onDone.current();toast.success(action==="retry"?"已安排报告整理":"已取消报告整理");}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}};
 return <><RecordSurface>
 <SurfaceHeader className="flex-row flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><FileTextIcon className="size-4 text-muted-foreground"/><SurfaceTitle className="text-sm">{draft?"报告草稿":body?"漏洞报告":"报告整理"}</SurfaceTitle><ReportStatusBadge status={status}/></div><div className="flex flex-wrap gap-1">
 {body&&<CopyButton text={body} successMessage="已复制报告"/>}
 <Button variant="ghost" size="sm" onClick={()=>setVersionsOpen(true)}><HistoryIcon/>版本记录</Button>
 {!finding.inherited&&(active?<Button variant="ghost" size="sm" disabled={busy} onClick={()=>act("cancel")}><SquareIcon/>取消整理</Button>:<Button variant="outline" size="sm" disabled={busy} onClick={()=>act("retry")}><RefreshCwIcon/>{status==="completed"?"重新整理":status==="failed"?"重试":"生成报告"}</Button>)}
 </div></SurfaceHeader>
 <SurfaceBody className="space-y-4">
 {error&&<p role="alert" className="text-sm text-destructive">{error}<Button size="sm" variant="link" onClick={load}>刷新</Button></p>}
 {status==="running"&&<p className="text-xs text-muted-foreground">{latest?.progress||"正在整理已有证据，测试任务继续运行。"}</p>}
 {latest?.error&&status!=="completed"&&<p className="text-sm text-amber-500">{latest.error}</p>}
 {draft&&<div className="rounded-md border border-amber-500/30 p-3 text-sm"><div className="font-medium">已有草稿，以下证据仍需补充</div><ul className="mt-2 list-disc space-y-1 pl-4">{latest?.gaps.map((g,i)=><li key={i}>{g}</li>)}</ul></div>}
 {finding.report_stale&&body&&<p className="text-sm text-amber-500">证据已更新，当前正文为上一版报告。</p>}
 {body?<DocumentView text={body} label="漏洞报告目录"/>:<p className="text-sm text-muted-foreground">发现与原始证据已保存，完整报告{active?"正在排队或整理":"尚待完善"}。</p>}
 {!!finding.report_quality?.source_refs?.length&&<p className="break-all text-xs text-muted-foreground">证据来源：{finding.report_quality.source_refs.slice(0,8).join(" · ")}{finding.report_quality.source_refs.length>8?" 等":""}</p>}
 {latest?.conversation_id&&<Link href={"/chat?c="+latest.conversation_id} className="text-xs text-muted-foreground hover:underline">查看报告整理过程 · 第 {latest.attempts} 次</Link>}
 </SurfaceBody></RecordSurface>
 <Dialog open={versionsOpen} onOpenChange={v=>{setVersionsOpen(v);if(!v)setOldBody("");}}><DialogContent className="max-h-[85vh] overflow-auto sm:max-w-4xl"><DialogHeader><DialogTitle>报告版本与生成记录</DialogTitle><DialogDescription>生成前的正文保留，可查看旧版本；报告整理不会重新执行测试。</DialogDescription></DialogHeader>
 <div className="space-y-2">{history?.jobs.map(j=><div key={j.id} className="flex flex-wrap justify-between gap-2 border-b py-2 text-xs"><span>证据版本 {j.evidence_version} · {reportStatusNames[j.state]??j.state} · {j.attempts} 次尝试</span><span className="text-muted-foreground">{new Date(j.created_at).toLocaleString("zh-CN")}</span>{j.error&&<p className="w-full text-amber-500">{j.error}</p>}</div>)}
 {history?.versions.map(v=><div key={v.id} className="flex items-center justify-between border-b py-2 text-xs"><span>历史正文 #{v.id} · {new Date(v.created_at).toLocaleString("zh-CN")}</span><Button size="sm" variant="ghost" onClick={async()=>{try{setOldBody((await api.findingReportVersion(finding.id,v.id)).body);}catch(e){toast.error((e as Error).message);}}}>查看</Button></div>)}
 {!history?.jobs.length&&!history?.versions.length&&<p className="py-6 text-sm text-muted-foreground">暂无生成记录，现有正文保持不变。</p>}</div>
 {oldBody&&<DocumentView text={oldBody} label="历史报告目录"/>}
 </DialogContent></Dialog></>;
}

export function TaskReportBackfillButton({findings}:{findings:Finding[]}){
 const [open,setOpen]=React.useState(false),[busy,setBusy]=React.useState(false),[error,setError]=React.useState("");
 const ids=[...new Set(findings.filter(f=>!f.inherited&&f.report_status!=="completed").map(f=>Number(f.finding_id||f.id)).filter(n=>Number.isSafeInteger(n)&&n>0))];
 const run=async()=>{setBusy(true);setError("");try{for(let i=0;i<ids.length;i+=20)await api.backfillFindingReports(ids.slice(i,i+20),false);setOpen(false);toast.success("已安排报告整理，现有测试继续运行");}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <><Button size="sm" variant="ghost" disabled={!ids.length} onClick={()=>setOpen(true)}>补齐报告</Button><Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v);}}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>补齐本任务报告</DialogTitle><DialogDescription>将为 {ids.length} 条待完善发现安排报告整理。仅使用已有证据，已完成的报告保留，不重新测试目标。</DialogDescription></DialogHeader>{error&&<p className="text-sm text-destructive">{error}</p>}<div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setOpen(false)}>取消</Button><Button disabled={busy||!ids.length} onClick={run}>{busy?"安排中…":"确认整理"}</Button></div></DialogContent></Dialog></>;
}
