"use client";
import * as React from "react";
import {SmartphoneIcon,BinaryIcon,RefreshCwIcon,FileCodeIcon,WorkflowIcon,CodeXmlIcon} from "lucide-react";
import {toast} from "sonner";
import {http} from "@/lib/api";
import {SettingsRow,SettingsSection} from "@/components/settings-layout";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Switch} from "@/components/ui/switch";
import {Badge} from "@/components/ui/badge";
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from "@/components/ui/select";
type Settings={index_enabled:boolean;audit_enabled:boolean;service_url:string;service_token_set:boolean;native_concurrency:number};
type Capability={settings:Settings;components:{key:string;name:string;state:string;detail:string}[];resources:{active:number;queued:number;limit:number}};
const labels:Record<string,string>={available:"可用",installed:"已安装",unconnected:"待连接",missing:"缺少组件",unconfigured:"未配置",unreachable:"不可达",saved:"已保存",pending:"待索引",indexed:"已索引",failed:"失败",skipped:"未审计",running:"分析中",done:"已完成",timeout:"超时",stopped:"已停止",cancel_pending:"取消中",claimed:"准备中",stopping:"停止中"};
export function ReverseAnalysisSettings(){
 const [data,setData]=React.useState<Capability|null>(null),[draft,setDraft]=React.useState<Settings|null>(null),[token,setToken]=React.useState(""),[busy,setBusy]=React.useState(false),[error,setError]=React.useState("");
 const load=React.useCallback(async(force=false)=>{try{const value=await http<Capability>("/reverse/capabilities"+(force?"?refresh=1":""));setData(value);setDraft(value.settings);setError("");}catch(e){setError((e as Error).message);}},[]);
 React.useEffect(()=>{void load();},[load]);
 async function save(){if(!draft)return;setBusy(true);try{const value=await http<Capability>("/reverse/capabilities",{method:"PUT",body:JSON.stringify({...draft,service_token_set:undefined,...(token?{service_token:token}:{})})});setData(value);setDraft(value.settings);setToken("");toast.success("分析配置已保存");}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}
 return <SettingsSection title="分析配置">
  <div className="flex items-center justify-between pb-3"><span className="text-xs text-muted-foreground">{error||"由 Worker 按任务需要调用。"}</span><Button size="sm" variant="ghost" disabled={busy} onClick={()=>void load(true)}><RefreshCwIcon className="size-4"/>检测</Button></div>
  {data?.components.map(item=>{const Icon=({rea:CodeXmlIcon,native:BinaryIcon,android:SmartphoneIcon,protocol:WorkflowIcon,whitebox:FileCodeIcon} as Record<string,typeof BinaryIcon>)[item.key]??BinaryIcon;return <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 border-t py-3"><div className="flex items-center gap-2 text-sm"><Icon className="size-4 text-muted-foreground"/>{item.name}<span className="text-xs text-muted-foreground">{item.detail}</span></div><Badge variant={item.state==="available"?"secondary":"outline"}>{labels[item.state]??item.state}</Badge></div>;})}
  {draft&&<>
   <SettingsRow title="逆向并发" ><Select value={String(draft.native_concurrency)} onValueChange={value=>setDraft({...draft,native_concurrency:Number(value)})}><SelectTrigger aria-label="逆向分析并发" className="w-24"><SelectValue/></SelectTrigger><SelectContent>{[1,2,3].map(n=><SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent></Select></SettingsRow>
   <SettingsRow title="代码分析服务" ><Input aria-label="代码分析服务地址" value={draft.service_url} onChange={e=>setDraft({...draft,service_url:e.target.value})} placeholder="http://服务地址:端口" className="w-72"/></SettingsRow>
   <SettingsRow title="服务令牌"><Input aria-label="代码分析服务令牌" type="password" autoComplete="new-password" value={token} onChange={e=>setToken(e.target.value)} placeholder={draft.service_token_set?"已配置，留空保留":"可选"} className="w-72"/></SettingsRow>
   <SettingsRow title="自动建立索引" ><Switch aria-label="自动建立代码索引" checked={draft.index_enabled} onCheckedChange={value=>setDraft({...draft,index_enabled:value,...(!value?{audit_enabled:false}:{})})}/></SettingsRow>
   <SettingsRow title="自动静态审计" ><Switch aria-label="自动静态审计" disabled={!draft.index_enabled} checked={draft.audit_enabled} onCheckedChange={value=>setDraft({...draft,audit_enabled:value})}/></SettingsRow>
   <div className="flex items-center justify-between pt-3"><span className="text-xs text-muted-foreground">{data?.resources.active??0} 个分析会话 · {data?.resources.queued??0} 个排队</span><Button size="sm" disabled={busy} onClick={()=>void save()}>保存分析配置</Button></div>
  </>}
 </SettingsSection>;
}
type Summary={sources:{id:string;name:string;kind:string;size:number;state:string}[];analyses:{id:string;name:string;state:string;findings:number}[];clues:number};
export function TaskCodeAnalysis({taskId}:{taskId:string|number}){
 const [data,setData]=React.useState<Summary|null>(null);
 React.useEffect(()=>{let live=true;let timer:ReturnType<typeof setTimeout>;const tick=async()=>{try{const r=await http<Summary>("/tasks/"+taskId+"/code-analysis");if(live)setData(r);}catch{}finally{if(live)timer=setTimeout(tick,5000);}};void tick();return()=>{live=false;clearTimeout(timer);};},[taskId]);
 if(!data||!data.sources.length&&!data.analyses.length)return null;
 return <section aria-label="任务代码分析" className="rounded-xl border bg-card/40 px-4 py-3"><div className="flex items-center gap-2 text-sm font-medium"><FileCodeIcon className="size-4"/>制品与代码分析<span className="text-xs font-normal text-muted-foreground">{data.clues} 条待验证线索</span></div><div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">{data.sources.slice(0,6).map(item=><div key={item.id} className="flex min-w-0 items-center gap-2 text-xs"><span className="max-w-56 truncate" title={item.name}>{item.name}</span><Badge variant="outline">{labels[item.state]??item.state}</Badge></div>)}{data.analyses.slice(0,6).map(item=><div key={item.id} className="flex items-center gap-2 text-xs"><span className="max-w-56 truncate">{item.name}</span><Badge variant="secondary">{labels[item.state]??item.state}</Badge></div>)}</div></section>;
}
