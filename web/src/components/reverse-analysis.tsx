"use client";
import { tr, getUILocale } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";

import * as React from "react";
import { useTaskSectionActive } from "@/components/team-workspace/task-section";
import { TaskRecordDetail } from "@/components/team-workspace/task-record-detail";
import {SmartphoneIcon,BinaryIcon,RefreshCwIcon,FileCodeIcon,WorkflowIcon,CodeXmlIcon,SearchIcon} from "lucide-react";
import {toast} from "sonner";
import {http} from "@/lib/api";
import {SettingsRow,SettingsSection} from "@/components/settings-layout";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Switch} from "@/components/ui/switch";
import {Badge} from "@/components/ui/badge";
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from "@/components/ui/sheet";
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from "@/components/ui/select";
type Settings={index_enabled:boolean;audit_enabled:boolean;service_url:string;service_token_set:boolean;native_concurrency:number};
type Capability={settings:Settings;components:{key:string;name:string;state:string;detail:string}[];resources:{active:number;queued:number;limit:number}};
const labels:Record<string,string>={get available() { return tr("可用"); },get installed() { return tr("已安装"); },get unconnected() { return tr("待连接"); },get missing() { return tr("缺少组件"); },get unconfigured() { return tr("未配置"); },get unreachable() { return tr("不可达"); },get saved() { return tr("已保存"); },get pending() { return tr("待索引"); },get indexed() { return tr("已索引"); },get failed() { return tr("失败"); },get skipped() { return tr("未审计"); },get running() { return tr("分析中"); },get done() { return tr("已完成"); },get timeout() { return tr("超时"); },get stopped() { return tr("已停止"); },get cancel_pending() { return tr("取消中"); },get claimed() { return tr("准备中"); },get stopping() { return tr("停止中"); }};
export function ReverseAnalysisSettings(){
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
 const [data,setData]=React.useState<Capability|null>(null),[draft,setDraft]=React.useState<Settings|null>(null),[token,setToken]=React.useState(""),[busy,setBusy]=React.useState(false),[error,setError]=React.useState("");
 const load=React.useCallback(async(force=false)=>{try{const value=await http<Capability>("/reverse/capabilities"+(force?"?refresh=1":""));setData(value);setDraft(value.settings);setError("");}catch(e){setError((e as Error).message);}},[]);
 React.useEffect(()=>{void load();},[load]);
 async function save(){if(!draft)return;setBusy(true);try{const value=await http<Capability>("/reverse/capabilities",{method:"PUT",body:JSON.stringify({...draft,service_token_set:undefined,...(token?{service_token:token}:{})})});setData(value);setDraft(value.settings);setToken("");toast.success(tr("分析配置已保存"));}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}
 return <SettingsSection title={tr("分析配置")}>
  <div className="flex items-center justify-between pb-3"><span className="text-xs text-muted-foreground">{error||tr("由 Worker 按任务需要调用。")}</span><Button size="sm" variant="ghost" disabled={busy} onClick={()=>void load(true)}><RefreshCwIcon className="size-4"/>{tr("检测")}</Button></div>
  {data?.components.map(item=>{const Icon=({rea:CodeXmlIcon,native:BinaryIcon,android:SmartphoneIcon,protocol:WorkflowIcon,whitebox:FileCodeIcon} as Record<string,typeof BinaryIcon>)[item.key]??BinaryIcon;return <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 border-t py-3"><div className="flex items-center gap-2 text-sm"><Icon className="size-4 text-muted-foreground"/>{item.name}<span className="text-xs text-muted-foreground">{item.detail}</span></div><Badge variant={item.state==="available"?"secondary":"outline"}>{labels[item.state]??item.state}</Badge></div>;})}
  {draft&&<>
   <SettingsRow title={tr("逆向并发")} ><Select value={String(draft.native_concurrency)} onValueChange={value=>setDraft({...draft,native_concurrency:Number(value)})}><SelectTrigger aria-label={tr("逆向分析并发")} className="w-24"><SelectValue/></SelectTrigger><SelectContent>{[1,2,3].map(n=><SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent></Select></SettingsRow>
   <SettingsRow title={tr("代码分析服务")} ><Input aria-label={tr("代码分析服务地址")} value={draft.service_url} onChange={e=>setDraft({...draft,service_url:e.target.value})} placeholder={tr("http://服务地址:端口")} className="w-72"/></SettingsRow>
   <SettingsRow title={tr("服务令牌")}><Input aria-label={tr("代码分析服务令牌")} type="password" autoComplete="new-password" value={token} onChange={e=>setToken(e.target.value)} placeholder={draft.service_token_set?tr("已配置，留空保留"):tr("可选")} className="w-72"/></SettingsRow>
   <SettingsRow title={tr("自动建立索引")} ><Switch aria-label={tr("自动建立代码索引")} checked={draft.index_enabled} onCheckedChange={value=>setDraft({...draft,index_enabled:value,...(!value?{audit_enabled:false}:{})})}/></SettingsRow>
   <SettingsRow title={tr("自动静态审计")} ><Switch aria-label={tr("自动静态审计")} disabled={!draft.index_enabled} checked={draft.audit_enabled} onCheckedChange={value=>setDraft({...draft,audit_enabled:value})}/></SettingsRow>
   <div className="flex items-center justify-between pt-3"><span className="text-xs text-muted-foreground">{data?.resources.active??0} {" "}{tr("个分析会话 ·")}{" "}{data?.resources.queued??0} {" "}{tr("个排队")}</span><Button size="sm" disabled={busy} onClick={()=>void save()}>{tr("保存分析配置")}</Button></div>
  </>}
 </SettingsSection>;
}
type Summary={sources:{id:string;name:string;kind:string;size:number;state:string}[];analyses:{id:string;name:string;state:string;findings:number}[];clues:number};
export function TaskCodeAnalysis({taskId,compact=false,showEmpty=false}:{taskId:string|number;compact?:boolean;showEmpty?:boolean}){
  "use no memo"; // Locale lookups depend on the active external language store.

  useUILanguage();
 const visible=useTaskSectionActive();
 const [error,setError]=React.useState(false);
 const [data,setData]=React.useState<Summary|null>(null);
 const [open,setOpen]=React.useState(false);
 const [query,setQuery]=React.useState("");
 const [kind,setKind]=React.useState<"all"|"source"|"analysis">("all");
 const [selected,setSelected]=React.useState<{kind:"source"|"analysis";id:string}|null>(null);
 const [revision,refresh]=React.useReducer(value=>value+1,0);
 React.useEffect(()=>{setData(null);setOpen(false);setSelected(null);setQuery("");},[taskId]);
 React.useEffect(()=>{if(!visible)return;const controller=new AbortController();let live=true;let timer:ReturnType<typeof setTimeout>;const tick=async()=>{try{const r=await http<Summary>("/tasks/"+taskId+"/code-analysis",{signal:controller.signal});if(live){setData(r);setError(false);}}catch{if(live)setError(true);}finally{if(live)timer=setTimeout(tick,5000);}};void tick();return()=>{live=false;controller.abort();clearTimeout(timer);};},[taskId,visible,revision]);
 if(compact&&(!data||!data.sources.length&&!data.analyses.length))return null;
 if(!compact&&!showEmpty&&!data?.sources.length&&!data?.analyses.length)return null;
 const content = <section aria-label={tr("任务代码分析")} className="space-y-4">
  <p className="text-xs text-muted-foreground">{data?.sources.length??0} {" "}{tr("个制品 ·")}{" "}{data?.analyses.length??0} {" "}{tr("项分析 ·")}{" "}{data?.clues??0} {" "}{tr("条待验证线索")}</p>
  {data?.sources.map(item=><div key={"source-"+item.id} className="flex min-w-0 items-center justify-between gap-3 border-b pb-2 text-xs"><span className="min-w-0 break-all">{item.name}</span><Badge variant="outline" className="shrink-0">{labels[item.state]??item.state}</Badge></div>)}
  {data?.analyses.map(item=><div key={"analysis-"+item.id} className="flex min-w-0 items-center justify-between gap-3 border-b pb-2 text-xs"><span className="min-w-0 break-all">{item.name}</span><Badge variant="secondary" className="shrink-0">{labels[item.state]??item.state}</Badge></div>)}
 </section>;
 const text=query.trim().toLocaleLowerCase();
 const sources=data?.sources.filter(item=>!text||`${item.name} ${item.kind} ${item.state}`.toLocaleLowerCase().includes(text))??[];
 const analyses=data?.analyses.filter(item=>!text||`${item.name} ${item.state}`.toLocaleLowerCase().includes(text))??[];
 const chosenSource=selected?.kind==="source"?data?.sources.find(item=>item.id===selected.id):undefined;
 const chosenAnalysis=selected?.kind==="analysis"?data?.analyses.find(item=>item.id===selected.id):undefined;
 const shown=(kind==="analysis"?0:sources.length)+(kind==="source"?0:analyses.length);
 if(!compact)return <div className="task-record-workspace task-record-artifacts">
  <div className="task-record-summary"><div><span>{tr("代码制品")}</span><strong>{data?.sources.length??"—"}</strong><small>{tr("本任务保存")}</small></div><div><span>{tr("分析作业")}</span><strong>{data?.analyses.length??"—"}</strong><small>{tr("保留各自处理状态")}</small></div><div><span>{tr("待验证线索")}</span><strong>{data?.clues??"—"}</strong><small>{tr("线索仍需独立验证")}</small></div></div>
  <div className="task-record-toolbar"><label className="task-record-search"><SearchIcon/><input aria-label={tr("搜索文件与分析")} placeholder={tr("搜索名称、类型或状态")} value={query} onChange={event=>setQuery(event.target.value)}/></label><button type="button" className="task-record-refresh" onClick={refresh}><RefreshCwIcon/>{tr("刷新")}</button></div>
  <div className="task-record-artifact-filter" aria-label={tr("记录类型")}>{([['all','全部记录'],['source','代码制品'],['analysis','分析作业']] as const).map(([value,label])=><button key={value} type="button" aria-pressed={kind===value} onClick={()=>setKind(value)}>{tr(label)}</button>)}</div>
  {error&&<p className="task-record-notice" role="alert">{tr("制品暂时无法读取")}</p>}
  <div className="task-record-split"><section className="task-record-list" aria-label={tr("文件与分析列表")}><header className="task-record-list-header"><h3>{tr("文件与分析")}</h3><span>{tr("{{v0}} 条记录",{v0:shown})}</span></header>
   {kind!=="analysis"&&sources.map(item=><button type="button" key={'source-'+item.id} className="task-record-row" aria-pressed={selected?.kind==="source"&&selected.id===item.id} onClick={()=>setSelected({kind:"source",id:item.id})}><span className="task-record-kind"><FileCodeIcon className="size-4"/></span><span className="task-record-row-main"><strong>{item.name}</strong><small>{item.kind} · {Number(item.size).toLocaleString(getUILocale())} B</small></span><span className="task-record-row-side">{labels[item.state]??item.state}</span></button>)}
   {kind!=="source"&&analyses.map(item=><button type="button" key={'analysis-'+item.id} className="task-record-row" aria-pressed={selected?.kind==="analysis"&&selected.id===item.id} onClick={()=>setSelected({kind:"analysis",id:item.id})}><span className="task-record-kind"><CodeXmlIcon className="size-4"/></span><span className="task-record-row-main"><strong>{item.name}</strong><small>{tr("{{v0}} 条待验证线索",{v0:item.findings})}</small></span><span className="task-record-row-side">{labels[item.state]??item.state}</span></button>)}
   {!data&&!error&&<p className="task-record-empty" role="status">{tr("正在读取制品…")}</p>}
   {data&&!shown&&<p className="task-record-empty">{query?tr("没有匹配的记录"):tr("暂无代码制品")}</p>}
  </section><TaskRecordDetail open={!!chosenSource||!!chosenAnalysis} title={chosenSource?tr("制品详情"):chosenAnalysis?tr("分析详情"):tr("记录详情")} description={chosenSource?.name??chosenAnalysis?.name} onClose={()=>setSelected(null)}>
   {chosenSource&&<dl className="task-record-facts"><dt>{tr("名称")}</dt><dd>{chosenSource.name}</dd><dt>{tr("类型")}</dt><dd>{chosenSource.kind}</dd><dt>{tr("状态")}</dt><dd>{labels[chosenSource.state]??chosenSource.state}</dd><dt>{tr("大小")}</dt><dd>{Number(chosenSource.size).toLocaleString(getUILocale())} B</dd><dt>{tr("制品编号")}</dt><dd>{chosenSource.id}</dd></dl>}
   {chosenAnalysis&&<dl className="task-record-facts"><dt>{tr("名称")}</dt><dd>{chosenAnalysis.name}</dd><dt>{tr("状态")}</dt><dd>{labels[chosenAnalysis.state]??chosenAnalysis.state}</dd><dt>{tr("待验证线索")}</dt><dd>{chosenAnalysis.findings}</dd><dt>{tr("分析编号")}</dt><dd>{chosenAnalysis.id}</dd></dl>}
  </TaskRecordDetail></div>
 </div>;
 return <>
  <button type="button" className="task-status-link" onClick={()=>setOpen(true)} aria-label={tr("查看制品与代码分析")}>
   <FileCodeIcon className="size-3.5"/><span>{tr("制品 {{v0}}", {v0: data?.sources.length??0})}</span><span className="text-muted-foreground">{tr("线索")}{" "}{data?.clues??0}</span>
  </button>
  <Sheet open={open} onOpenChange={setOpen}><SheetContent className="flex min-h-0 flex-col sm:max-w-lg">
   <SheetHeader><SheetTitle>{tr("制品与代码分析")}</SheetTitle><SheetDescription className="sr-only">{tr("任务制品、分析状态和待验证线索")}</SheetDescription></SheetHeader>
   <div className="min-h-0 flex-1 overflow-auto px-4 pb-6">{content}</div>
  </SheetContent></Sheet>
 </>;
}
