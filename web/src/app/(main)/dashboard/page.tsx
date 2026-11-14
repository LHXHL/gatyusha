"use client";
import * as React from "react";
import Link from "next/link";
import {Activity,ArrowUpRight,Bug,Check,ChevronRight,Clock,Layers,Network,Plus,ShieldCheck,Target,Zap} from "lucide-react";
import {WorkspaceHeader} from "@/components/workspace-header";
import {Button} from "@/components/ui/button";
import {StatusBadge} from "@/components/status-badge";
import {api} from "@/lib/api";
import {TokenPanel,formatTokens} from "@/components/dashboard/token-panel";
import type {Task,Finding,FindingStats,Stats,Settings,Activity as EventItem,DashboardUsage,MeterFilters,InterceptPending,LLMProfile,Agent,MCPServer,SkillItem,Tool,TrafficExchange} from "@/lib/types";
import "./dashboard.css";

const initial={
 tasksReady:false,assetsReady:false,tasks:[] as Task[],findings:[] as Finding[],findingStats:null as FindingStats|null,stats:null as Stats|null,settings:null as Settings|null,
 events:[] as EventItem[],assets:{} as Record<string,number>,pending:[] as InterceptPending[],profiles:[] as LLMProfile[],
 agents:[] as Agent[],mcps:[] as MCPServer[],skills:[] as SkillItem[],tools:[] as Tool[],traffic:[] as TrafficExchange[],trafficTotal:0,
};
const rel=(value?:string|number)=>{
 if(!value)return "暂无活动";
 const t=typeof value==="number"?value*1000:Date.parse(value);if(!Number.isFinite(t))return "—";
 const seconds=Math.max(0,Math.floor((Date.now()-t)/1000));
 return seconds<60?"刚刚":seconds<3600?Math.floor(seconds/60)+"分钟前":seconds<86400?Math.floor(seconds/3600)+"小时前":Math.floor(seconds/86400)+"天前";
};
const taskLabel=(t:Task)=>t.name||t.description||"任务 #"+t.id;
const activityNames:Record<string,string>={tool_use:"调用工具",tool_result:"执行结果",text:"Agent 回复",thinking:"分析中",result:"完成一轮",error:"执行异常",user:"用户交接"};
const assetNames:Record<string,string>={root_domain:"根域名",subdomain:"子域名",ip:"IP 地址",service:"服务",endpoint:"接口",app:"应用"};
function PanelHead({icon:Icon,title,sub,href}:{icon:React.ElementType;title:string;sub?:string;href?:string}){
 return <div className="dash-panel-head"><div><h2><Icon/>{title}</h2>{sub&&<p>{sub}</p>}</div>{href&&<Link className="dash-more" href={href}>查看全部<ArrowUpRight/></Link>}</div>;
}
function Kpi({title,value,children,icon:Icon,href,tone}:{title:string;value:React.ReactNode;children:React.ReactNode;icon:React.ElementType;href:string;tone:string}){
 return <Link href={href} className="dash-kpi" data-tone={tone}><div className="dash-kpi-label"><span>{title}</span><Icon/></div><strong>{value}</strong><div className="dash-kpi-detail">{children}</div><ArrowUpRight className="dash-kpi-arrow"/></Link>;
}
export default function DashboardPage(){
 const [data,setData]=React.useState(initial),[partial,setPartial]=React.useState(false),[updated,setUpdated]=React.useState<Date>();
 const [days,setDays]=React.useState(30),[filters,setFilters]=React.useState<MeterFilters>({profile:"all",source:"all",task:""});
 const [usage,setUsage]=React.useState<DashboardUsage|null>(null),[usageLoading,setUsageLoading]=React.useState(true),[usageError,setUsageError]=React.useState(""),[retry,setRetry]=React.useState(0);
 React.useEffect(()=>{
  let alive=true;
  const pending=new Set<string>(),failed=new Set<string>();
  const jobs:[string,()=>Promise<Partial<typeof initial>>][]=[
   ["tasks",async()=>({tasks:(await api.tasks()).tasks.filter(t=>t.kind!=="modeling"),tasksReady:true})],
   ["findings",async()=>({findings:(await api.findingsPage({page:1,pageSize:6,sort:"severity"})).items})],
   ["findingStats",async()=>({findingStats:await api.findingStats()})],["stats",async()=>({stats:await api.stats()})],
   ["settings",async()=>({settings:await api.settings()})],["events",async()=>({events:(await api.activity(undefined,{limit:30})).items})],
   ["assets",async()=>({assets:await api.assetCounts(),assetsReady:true})],["pending",async()=>({pending:await api.interceptPending()})],
   ["profiles",async()=>({profiles:await api.llmProfiles()})],["agents",async()=>({agents:await api.agents()})],
   ["mcps",async()=>({mcps:await api.mcpServers()})],["skills",async()=>({skills:await api.skills()})],["tools",async()=>({tools:await api.tools()})],
   ["traffic",async()=>{const t=await api.traffic(0,3);return {traffic:t.exchanges??[],trafficTotal:t.count??t.total??0};}],
  ];
  const tick=()=>{for(const [key,read]of jobs){
   if(pending.has(key))continue;pending.add(key);
   void read().then(patch=>{if(alive){setData(previous=>({...previous,...patch}));failed.delete(key);setPartial(failed.size>0);setUpdated(new Date());}})
    .catch(()=>{if(alive){failed.add(key);setPartial(true);}}).finally(()=>pending.delete(key));
  }};
  tick();const timer=setInterval(tick,10000);
  return()=>{alive=false;clearInterval(timer);};
 },[]);
 React.useEffect(()=>{
  const abort=new AbortController();let busy=false;
  setUsage(null);setUsageLoading(true);setUsageError("");
  const load=async()=>{
   if(busy)return;busy=true;
   try{const response=await api.usageStats(days,filters,abort.signal);if(!abort.signal.aborted){setUsage(response);setUsageError("");}}
   catch(e){if(!abort.signal.aborted)setUsageError((e as Error).message);}
   finally{busy=false;if(!abort.signal.aborted)setUsageLoading(false);}
  };
  void load();const timer=setInterval(()=>void load(),10000);
  return()=>{abort.abort();clearInterval(timer);};
 },[days,filters,retry]);
 const retryUsage=React.useCallback(()=>setRetry(n=>n+1),[]);
 const running=data.tasks.filter(t=>t.status==="running"&&!t.paused&&!t.queued);
 const queued=data.tasks.filter(t=>t.queued),paused=data.tasks.filter(t=>t.paused||String(t.status)==="paused");
 const completed=data.tasks.filter(t=>t.status==="done").length;
 const assetTotal=Object.values(data.assets).reduce((s,n)=>s+n,0);
 const recentTasks=[...data.tasks].sort((a,b)=>Number(running.includes(b))-Number(running.includes(a))||(b.last_activity_unix??b.created_unix??0)-(a.last_activity_unix??a.created_unix??0)).slice(0,4);
 const events=data.events.filter(e=>e.kind!=="usage"&&e.kind!=="thinking").sort((a,b)=>b.seq-a.seq).slice(0,6);
 const assets=Object.entries(data.assets).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).slice(0,5);
 const defaultProfile=data.profiles.find(p=>p.is_default);
 const high=(data.findingStats?.critical??0)+(data.findingStats?.high??0);
 const periodLabel=days?("近 "+days+" 天"):"全部账本";
 return <div className="dashboard-v2">
  <WorkspaceHeader title="仪表盘" compact actions={<><span className={"dash-sync "+(partial?"is-stale":"")}><i/>{partial?"部分数据待更新":updated?"更新于 "+updated.toLocaleTimeString("zh-CN",{hour12:false}):"正在更新"}</span><Button variant="outline" size="sm" asChild><Link href="/chat">开始对话</Link></Button><Button size="sm" asChild><Link href="/function/tasks"><Plus className="size-3.5"/>发起任务</Link></Button></>}/>
  <div className="dash-intro"><div><span className="dash-eyebrow">安全工作概览</span><h2>{!data.tasksReady?"正在读取任务状态":running.length?"正在推进 "+running.length+" 个测试任务":"当前没有运行中的任务"}</h2></div><div className="dash-intro-meta"><Clock/><span>{queued.length?queued.length+" 个任务排队中":paused.length?paused.length+" 个任务已暂停":"当前没有排队任务"}</span></div></div>
  <div className="dash-kpis" aria-label="工作概览指标">
   <Kpi title="运行中任务" value={data.tasksReady?running.length:"—"} icon={Target} tone="blue" href="/function/tasks"><span>累计 {data.tasks.length} 个任务</span><span>已完成 {completed}</span></Kpi>
   <Kpi title="漏洞发现" value={data.findingStats?.total??"—"} icon={Bug} tone="rose" href="/function/findings"><span className={high?"dash-risk-text":""}>严重 / 高危 {high}</span><span>待处理 {data.findingStats?.pending??0}</span></Kpi>
   <Kpi title="已登记资产" value={data.assetsReady?assetTotal.toLocaleString("zh-CN"):"—"} icon={Network} tone="teal" href="/function/assets"><span>{Object.values(data.assets).filter(n=>n>0).length} 类资产</span><span>域名、服务与接口</span></Kpi>
   <Kpi title="Token 用量" value={usage?formatTokens(usage.summary.total_tokens):"—"} icon={Zap} tone="violet" href="/function/llm-records"><span>{periodLabel}</span><span>{usage?usage.summary.calls.toLocaleString("zh-CN")+" 次调用":"读取调用账本"}</span></Kpi>
  </div>
  {data.pending.length>0&&<Link href="/system/intercept/approvals" className="dash-attention"><ShieldCheck/><div><strong>{data.pending.length} 项操作等待审批</strong><span>处理后，相关检查可继续执行。</span></div><ChevronRight/></Link>}
  <div className="dash-primary-grid">
   <section className="dash-panel" aria-label="任务进展"><PanelHead icon={Target} title="任务进展" sub={running.length?"运行中的任务优先显示":"最近更新的测试任务"} href="/function/tasks"/>
    <div className="dash-task-list">{recentTasks.length?recentTasks.map(t=>{
     const isPaused=t.paused||String(t.status)==="paused",state=isPaused?"paused":t.queued?"queued":t.status;
     const pct=t.goals_total?Math.min(100,Math.round((t.goals_met??0)/t.goals_total*100)):null;
     return <Link className="dash-task-row" href={"/function/tasks/detail?id="+t.id} key={t.id}>
      <span className={"dash-task-symbol "+(running.includes(t)?"is-running":"")}><Target/></span>
      <div className="dash-task-copy"><div><strong>{taskLabel(t)}</strong><StatusBadge domain="task" value={state} dot/></div>
       <p>{isPaused?"已暂停，等待恢复":t.queued?"已加入队列，等待执行":t.status==="done"?"任务已完成":t.status==="failed"?"任务执行失败，可查看已保存的结果":t.status==="timeout"?"已到任务时限，结果已收尾":t.progress?.message||t.target_input||t.goal||"等待执行"}</p><small>#{t.id} · {rel(t.last_activity_unix??t.created_unix)}</small></div>
      <div className="dash-task-progress">{pct!==null?<><strong>{t.goals_met??0}<span> / {t.goals_total}</span></strong><div><i style={{width:pct+"%"}}/></div><small>目标进度</small></>:<small>{(t.in_flight??0)>0?t.in_flight+" 个检查执行中":"暂无目标进度"}</small>}</div><ChevronRight className="dash-row-arrow"/>
     </Link>;
    }):<div className="dash-empty"><Target/><strong>{data.tasksReady?"还没有测试任务":"正在读取任务"}</strong><span>发起任务后，在这里查看执行进展。</span><Link href="/function/tasks">创建任务<ArrowUpRight/></Link></div>}</div>
   </section>
   <section className="dash-panel" aria-label="重点发现"><PanelHead icon={Bug} title="重点发现" sub="按严重程度排序" href="/function/findings"/>
    <div className="dash-finding-list">{data.findings.length?data.findings.slice(0,4).map(f=><Link href={"/function/findings/detail?id="+f.id} className="dash-finding-row" key={f.id}>
     <StatusBadge domain="severity" value={f.severity}/><div><strong>{f.name||f.vulnclass||"漏洞详情"}</strong><p>{f.summary||f.task_description||"查看发现详情与验证证据"}</p><small>{f.task_id?"任务 #"+f.task_id+" · ":""}{rel(f.ts)}</small></div><ChevronRight/></Link>):<div className="dash-empty"><ShieldCheck/><strong>暂无漏洞发现</strong><span>已入库的发现将在这里展示。</span></div>}</div>
   </section>
  </div>
  <TokenPanel usage={usage} days={days} filters={filters} loading={usageLoading} error={usageError} onDays={setDays} onFilters={setFilters} retry={retryUsage}/>
  <div className="dash-secondary-grid">
   <section className="dash-panel" aria-label="最近活动"><PanelHead icon={Activity} title="最近活动" sub="最近的执行与交接记录" href="/function/tasks"/>
    <div className="dash-events">{events.length?events.map((e,i)=><div className="dash-event" key={e.seq??i}><span className={"dash-event-dot "+(e.is_error?"is-error":"")}/><div><div><strong>{e.tool||activityNames[e.kind]||e.kind}</strong><time>{rel(e.ts)}</time></div><p>{e.summary||activityNames[e.kind]||"执行记录"}</p><small>{e.worker==="planner"?"规划 Agent":e.worker==="mainagent"?"主 Agent":e.worker}</small></div></div>):<div className="dash-empty"><Activity/><span>任务执行后，这里会展示最新活动。</span></div>}</div>
   </section>
   <section className="dash-panel" aria-label="资产与运行环境"><PanelHead icon={Layers} title="资产与运行环境" sub="已登记资产与当前配置"/>
    <div className="dash-environment">
     <div className="dash-assets">{assets.length?assets.map(([key,count])=><Link href="/function/assets" key={key}><div><span>{assetNames[key]??key}</span><strong>{count.toLocaleString("zh-CN")}</strong></div><div className="dash-asset-bar"><i style={{width:(count/Math.max(assetTotal,1)*100)+"%"}}/></div></Link>):<p className="dash-muted">暂无资产数据</p>}</div>
     <div className="dash-runtime">
      <Link href="/system/llm"><span>模型服务</span><strong>{data.stats?(data.stats.llm_configured?<><Check/>已配置</>:"未配置"):"读取中"}</strong></Link>
      <Link href="/system/settings"><span>流量捕获</span><strong>{data.settings?(data.settings.traffic_capture?"已开启":"已关闭"):"读取中"}</strong></Link>
      <Link href="/system/llm"><span>默认模型</span><strong title={defaultProfile?.model}>{defaultProfile?.name||"未设置"}</strong></Link>
      <Link href="/function/traffic"><span>已采集请求</span><strong>{data.trafficTotal.toLocaleString("zh-CN")}<ArrowUpRight/></strong></Link>
     </div>
    </div>
    <div className="dash-capabilities">{[
     {name:"Agent",count:data.agents.length,path:"agents"},{name:"MCP",count:data.mcps.length,path:"mcp"},
     {name:"Skill",count:data.skills.length,path:"skills"},{name:"工具",count:data.tools.filter(t=>t.enabled).length,path:"tools"},
    ].map(c=><Link key={c.name} href={"/system/"+c.path}>{c.name}<strong>{c.count}</strong><ArrowUpRight/></Link>)}</div>
   </section>
  </div>
 </div>;
}
