"use client";
import { tr } from "@/lib/i18n/core";
import { useUILanguage } from "@/lib/i18n/provider";

import * as React from "react";
import { useTaskSectionActive } from "@/components/team-workspace/task-section";
import {ArrowLeft,ArrowRight,RotateCw,Plus,X,Globe,Hand,Play,LogIn,LoaderCircle} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {http} from "@/lib/api";
import {emptyBrowserSelection,parseBrowserSelection,reconcileBrowserSelection,selectBrowserTab,type BrowserTabSelection} from "@/lib/task-browser-selection";

type Tab={id:string;url:string;title?:string;loading?:boolean;human:boolean;worker:string;loginRequested?:boolean};
type Session={id:string;name:string;worker:string;url:string;human:boolean;shared:boolean;authLocked:boolean;loginRequested?:boolean;tabs:Tab[]};
type Workspace={sessions:Session[];targets:string[];can_open:boolean;paused:boolean;lifecycle:string;idle_minutes:number};
const emptyWorkspace=():Workspace=>({sessions:[],targets:[],can_open:false,paused:false,lifecycle:"",idle_minutes:15});
export function useTaskBrowserSessions(taskId:string,active:boolean){
 const owner=React.useRef(taskId);owner.current=taskId;
 const [snapshot,setSnapshot]=React.useState({taskId,data:emptyWorkspace(),loaded:false});
 const [error,setError]=React.useState("");
 const refresh=React.useCallback(async(signal?:AbortSignal)=>{
  if(!taskId)return;
  const value=await http<Workspace>("/tasks/"+encodeURIComponent(taskId)+"/browser",{signal});
  if(!signal?.aborted&&owner.current===taskId){setSnapshot({taskId,data:value,loaded:true});setError("");}
 },[taskId]);
 React.useEffect(()=>{setSnapshot({taskId,data:emptyWorkspace(),loaded:false});setError("");},[taskId]);
 React.useEffect(()=>{
  if(!taskId||!active)return;
  const abort=new AbortController();let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{try{await refresh(abort.signal);}catch(e){if(!abort.signal.aborted&&owner.current===taskId)setError((e as Error).message);}
   finally{if(!abort.signal.aborted)timer=setTimeout(()=>void poll(),2000);}};
  void poll();return()=>{abort.abort();clearTimeout(timer);};
 },[taskId,active,refresh]);
 const setSessions=React.useCallback((value:React.SetStateAction<Session[]>)=>setSnapshot(current=>{
  if(current.taskId!==taskId)return current;
  return {...current,data:{...current.data,sessions:typeof value==="function"?value(current.data.sessions):value}};
 }),[taskId]);
 return {...(snapshot.taskId===taskId?snapshot.data:emptyWorkspace()),loaded:snapshot.taskId===taskId&&snapshot.loaded,setSessions,error,refresh};
}

export function TaskBrowserPanel({taskId,active,feed}:{taskId:string;active:boolean;feed:ReturnType<typeof useTaskBrowserSessions>}){
  "use no memo"; // Locale lookups depend on the active external language store.

  const {dir}=useUILanguage();
 const visible=useTaskSectionActive();
 const owner=React.useRef(taskId);owner.current=taskId;
 const alive=React.useRef(true),selectionRevision=React.useRef(0);
 React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const storageKey="gatyusha:task-browser:selection:"+taskId;
 const [saved,setSaved]=React.useState<{taskId:string;value:BrowserTabSelection;loaded:boolean}>(()=>({taskId,value:emptyBrowserSelection(),loaded:false}));
 React.useLayoutEffect(()=>{
  let value=emptyBrowserSelection();try{value=parseBrowserSelection(sessionStorage.getItem(storageKey));}catch{}
  selectionRevision.current++;setSaved({taskId,value,loaded:true});
 },[taskId,storageKey]);
 const prior=React.useRef<{taskId:string;sessions:Session[]}>({taskId,sessions:[]});
 const value=saved.taskId===taskId?saved.value:emptyBrowserSelection();
 const selection=feed.loaded?reconcileBrowserSelection(value,feed.sessions,prior.current.taskId===taskId?prior.current.sessions:[]):value;
 React.useEffect(()=>{
  if(saved.taskId!==taskId||!saved.loaded||!feed.loaded)return;
  setSaved(current=>current.taskId===taskId&&current.value!==selection?{...current,value:selection}:current);
  prior.current={taskId,sessions:feed.sessions};
  try{sessionStorage.setItem(storageKey,JSON.stringify(selection));}catch{}
 },[taskId,saved.taskId,saved.loaded,selection,feed.loaded,feed.sessions,storageKey]);
 const choose=React.useCallback((environment:string,tab?:string)=>{
  selectionRevision.current++;
  setSaved(current=>({taskId,value:selectBrowserTab(current.taskId===taskId?current.value:emptyBrowserSelection(),environment,tab),loaded:true}));
 },[taskId]);
 const [inputText,setInputText]=React.useState("");
 const [address,setAddress]=React.useState(""),[name,setName]=React.useState(""),[note,setNote]=React.useState("");
 const [image,setImage]=React.useState<{task:string;environment:string;tab:string;image:string}>(),[error,setError]=React.useState(""),[working,setWorking]=React.useState(false);
 const queue=React.useRef<Promise<unknown>>(Promise.resolve()),pending=React.useRef(0),view=React.useRef<HTMLDivElement>(null);
 const base="/tasks/"+encodeURIComponent(taskId)+"/browser";
 const env=feed.sessions.find(s=>s.id===selection.environment);
 const tab=env?.tabs.find(t=>t.id===selection.tabs[env.id]);
 const eid=env?.id??"",tid=tab?.id??"";
 React.useEffect(()=>{setAddress(tab?.url&&tab.url!=="about:blank"?tab.url:feed.targets[0]??"");},[tid,tab?.url,feed.targets[0]]);
 React.useEffect(()=>setName(env?.name??""),[eid,env?.name]);
 React.useEffect(()=>{setImage(undefined);setError("");setWorking(false);setInputText("");setNote("");},[taskId]);
 const send=React.useCallback((action:string,params:Record<string,unknown>={})=>{
  if(!eid||action==="screenshot"&&pending.current)return Promise.resolve();
  const revision=selectionRevision.current,targetTab=String(params.tab_id??tid);
  pending.current++;if(action!=="screenshot")setWorking(true);
  const current=()=>alive.current&&owner.current===taskId;
  const request=queue.current.then(async()=>{
   try{
    if(!current())return;
    const result=await http<{image?:string;tab_id?:string}>(base+"/"+eid,{method:"POST",body:JSON.stringify({action,tab_id:targetTab,...params})});
    if(!current())return;
    if(result.image)setImage({task:taskId,environment:eid,tab:targetTab,image:result.image});
    if(action!=="screenshot"){
     setError("");
     if(!["point","type","key","enter","scroll"].includes(action))await feed.refresh();
     if(!current())return;
     if(result.tab_id&&action==="new_tab"&&selectionRevision.current===revision)choose(eid,result.tab_id);
     if(pending.current===1&&["point","type","key","enter","scroll","navigate","back","forward","reload"].includes(action)){
      const frame=await http<{image?:string}>(base+"/"+eid,{method:"POST",body:JSON.stringify({action:"screenshot",tab_id:targetTab})});
      if(current()&&frame.image)setImage({task:taskId,environment:eid,tab:targetTab,image:frame.image});
     }
    }
   }catch(e){if(current()&&action!=="screenshot")setError((e as Error).message);}
   finally{pending.current--;if(current()&&!pending.current)setWorking(false);}
  });
  queue.current=request.catch(()=>{});return request;
 },[base,eid,tid,feed.refresh,taskId,choose]);
 React.useEffect(()=>{
  if(!tid||!visible)return;
  const frame=()=>{if(!document.hidden)void send("screenshot");};
  frame();const timer=setInterval(frame,1500);return()=>clearInterval(timer);
 },[tid,send,visible]);
 const create=async()=>{
  const url=address.trim()||feed.targets[0];
  if(!url){setError(tr("请输入任务范围内的站点地址"));return;}
  const revision=selectionRevision.current;setWorking(true);
  try{
   const result=await http<{environment_id:string;tab_id:string}>(base,{method:"POST",body:JSON.stringify({url,name:""})});
   if(!alive.current||owner.current!==taskId)return;
   await feed.refresh();
   if(alive.current&&owner.current===taskId){if(selectionRevision.current===revision)choose(result.environment_id,result.tab_id);setError("");}
  }catch(e){if(alive.current&&owner.current===taskId)setError((e as Error).message);}finally{if(alive.current&&owner.current===taskId)setWorking(false);}
 };
 const openNew=()=>{if(!env)void create();else void send("new_tab",{url:address.trim()||feed.targets[0]});};
 const tabLabel=(entry:Tab,index:number)=>entry.title?.trim()||(entry.url==="about:blank"?tr("新标签页"):entry.url||tr("标签页 ")+(index+1));
 const shortAddress=(url:string)=>{try{return new URL(url).host;}catch{return url;}};
 const moveTab=(event:React.KeyboardEvent<HTMLDivElement>)=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const index=tabs.indexOf(document.activeElement as HTMLButtonElement);if(index<0||!tabs.length)return;
  event.preventDefault();
  const forward=event.key===(dir==='rtl'?'ArrowLeft':'ArrowRight');
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(forward?1:-1)+tabs.length)%tabs.length;
  tabs[next].focus();tabs[next].click();
 };
 const human=!!tab?.human;
 const keyDown=(event:React.KeyboardEvent)=>{
  if(!human||event.nativeEvent.isComposing||event.key==="Process")return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="v")return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="a"){event.preventDefault();void send("key",{key:"ControlOrMeta+A"});return;}
  if(event.ctrlKey||event.metaKey||event.altKey)return;
  if(event.key.length===1){event.preventDefault();void send("type",{text:event.key});}
  else if(["Tab","Enter","Backspace","Delete","Escape","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown"].includes(event.key)){
   event.preventDefault();void send("key",{key:event.shiftKey&&event.key==="Tab"?"Shift+Tab":event.key});
  }
 };
 return <section className="overflow-hidden rounded-xl border bg-background" aria-label={tr("任务浏览器工作区")}>
  <div className="flex flex-wrap items-center gap-2 border-b bg-muted/20 p-3">
   <Globe className="size-4 text-muted-foreground"/>
   <select aria-label={tr("浏览器环境")} className="h-8 max-w-52 rounded-md border bg-background px-2 text-sm" value={eid} onChange={e=>choose(e.target.value)}>
    {feed.sessions.length?feed.sessions.map(s=><option key={s.id} value={s.id}>{s.name}</option>):<option value="">{tr("默认环境")}</option>}
   </select>
   <Button size="sm" variant="outline" disabled={working||!feed.can_open} onClick={create}><Plus className="size-3.5"/>{tr("新建环境")}</Button>
   {env&&<><Input aria-label={tr("环境名称")} className="h-8 w-36" value={name} maxLength={50} onChange={e=>setName(e.target.value)} onBlur={()=>{if(name.trim()&&name!==env.name)void send("rename",{name});}}/>
    <Button size="icon-sm" variant="ghost" aria-label={tr("关闭环境")} title={tr("关闭环境并清除其登录状态")} onClick={()=>void send("close_environment")}><X className="size-3.5"/></Button>
    <span className="ms-auto text-xs text-muted-foreground">{env.authLocked?tr("人工登录中"):human?tr("你正在操作"):tab?.worker?tr("Agent 正在使用"):tr("可交给 Agent")}</span></>}
  </div>
  <div className="flex items-center gap-1 overflow-x-auto border-b px-2 pt-2" role="tablist" aria-label={tr("浏览器标签页")} onKeyDown={moveTab}>
   {env?.tabs.map((t,i)=><div key={t.id} className={"flex min-w-0 max-w-64 shrink-0 items-center gap-1 rounded-t-md border border-b-0 "+(tid===t.id?"bg-muted":"text-muted-foreground")}>
    <button type="button" role="tab" aria-selected={tid===t.id} tabIndex={tid===t.id?0:-1} className="flex min-w-0 items-center gap-2 px-3 py-2 text-start text-xs" onClick={()=>choose(eid,t.id)} title={t.url}>
     {t.loading?<LoaderCircle className="size-3 shrink-0 animate-spin"/>:<Globe className="size-3 shrink-0"/>}
     <span className="min-w-0"><span className="block truncate font-medium">{tabLabel(t,i)}</span><span className="block truncate text-[10px] opacity-70">{shortAddress(t.url)}</span></span>
     <span title={t.loginRequested?tr("人工登录中"):t.human?tr("你正在操作"):t.worker?tr("Agent 正在使用"):tr("可交给 Agent")} className="shrink-0">
      {t.human||t.loginRequested?<Hand className="size-3"/>:t.worker?<Play className="size-3"/>:null}
     </span>
    </button>
    <Button size="icon-sm" variant="ghost" aria-label={tr("关闭标签页")+" "+tabLabel(t,i)} disabled={working||!t.human} title={t.human?tr("关闭标签页"):tr("接管标签页")} onClick={()=>void send("close_tab",{tab_id:t.id})}><X className="size-3"/></Button>
   </div>)}
   {env&&<Button size="icon-sm" variant="ghost" aria-label={tr("新建标签页")} disabled={working||!feed.can_open} onClick={openNew}><Plus className="size-3.5"/></Button>}
  </div>
  <form className="flex flex-wrap items-center gap-1.5 border-b p-2" onSubmit={e=>{e.preventDefault();openNew();}}>
   <Button type="button" size="icon-sm" variant="ghost" aria-label={tr("后退")} disabled={working||!human} onClick={()=>void send("back")}><ArrowLeft className="size-4"/></Button>
   <Button type="button" size="icon-sm" variant="ghost" aria-label={tr("前进")} disabled={working||!human} onClick={()=>void send("forward")}><ArrowRight className="size-4"/></Button>
   <Button type="button" size="icon-sm" variant="ghost" aria-label={tr("刷新页面")} disabled={working||!human} onClick={()=>void send("reload")}><RotateCw className="size-4"/></Button>
   <Input aria-label={tr("站点地址")} className="h-8 min-w-32 flex-1" placeholder={tr("输入任务范围内的站点地址")} value={address} onChange={e=>setAddress(e.target.value)} disabled={!feed.can_open}/>
   <Button type="submit" size="sm" disabled={working||!feed.can_open}>{tr("新标签打开")}</Button>
   <Button type="button" size="sm" variant="outline" disabled={working||!feed.can_open||!tab||!human} onClick={()=>void send("navigate",{url:address.trim()})}>{tr("当前页打开")}</Button>
  </form>
  {(error||feed.error)&&<p role="alert" className="px-3 py-2 text-sm text-destructive">{error||feed.error}</p>}
  {feed.paused&&<p className="px-3 py-2 text-xs text-muted-foreground">{tr("任务已暂停，Agent 停止操作；你可以继续登录和浏览。")}</p>}
  {tab?<div ref={view} role="application" aria-label={tr("交互浏览器画面")} tabIndex={human?0:-1} className={"relative outline-none "+(human?"cursor-crosshair":"")}
   onCompositionEnd={e=>{if(human&&e.data)void send("type",{text:e.data});}} onKeyDown={keyDown} onPaste={e=>{if(human){e.preventDefault();void send("type",{text:e.clipboardData.getData("text").slice(0,4096)});}}}
   onWheel={e=>{if(human)void send("scroll",{x:e.deltaX,y:e.deltaY});}}>
   {image?.task===taskId&&image.environment===eid&&image.tab===tid?<img alt={tr("任务浏览器画面")} draggable={false} src={"data:image/jpeg;base64,"+image.image} className="mx-auto block h-auto w-auto max-h-[62vh] max-w-full"
    onClick={e=>{if(!human)return;view.current?.focus();const box=e.currentTarget.getBoundingClientRect();void send("point",{x:(e.clientX-box.left)*1100/box.width,y:(e.clientY-box.top)*700/box.height});}}/>:<div className="flex min-h-72 items-center justify-center text-sm text-muted-foreground">{tr("正在读取页面…")}</div>}
  </div>:<div className="flex min-h-80 flex-col items-center justify-center gap-3 px-6 text-center">
   <Globe className="size-9 text-muted-foreground/50"/><p className="text-sm">{feed.can_open?tr("打开站点，开始浏览或登录"):tr("当前任务已结束")}</p>
   <p className="max-w-md text-xs leading-6 text-muted-foreground">{feed.can_open?tr("环境内的标签页共用浏览器状态。需要不同账号或匿名访问时，新建独立环境。"):tr("浏览器环境已回收，任务证据仍保留。")} </p>
   {!!feed.targets.length&&feed.can_open&&<div className="flex flex-wrap justify-center gap-2">{feed.targets.slice(0,3).map(url=><button key={url} className="max-w-80 truncate rounded-md border px-3 py-1.5 text-xs" onClick={()=>setAddress(url)} title={url}>{url}</button>)}</div>}
  </div>}
  {human&&<form className="flex items-center gap-2 border-t px-3 py-2" onSubmit={e=>{e.preventDefault();if(inputText){void send("type",{text:inputText});setInputText("");}}}>
   <Input type="password" autoComplete="off" aria-label={tr("浏览器输入")} className="h-8 min-w-0 flex-1" placeholder={tr("输入文字（支持中文），发送到页面当前焦点")} value={inputText} maxLength={4096} onChange={e=>setInputText(e.target.value)}/>
   <Button size="sm" variant="outline" type="submit" disabled={!inputText}>{tr("输入")}</Button>
   <Button size="sm" variant="outline" type="button" onClick={()=>void send("key",{key:"Enter"})}>{tr("回车")}</Button>
  </form>}
  {tab&&<div className="flex flex-wrap items-center gap-2 border-t p-3">
   <Button size="sm" variant="outline" onClick={()=>void send(human?"release":"take")}><Hand className="size-3.5"/>{human?tr("交还标签页"):tr("接管标签页")}</Button>
   <Button size="sm" variant="outline" onClick={()=>void send("login")}><LogIn className="size-3.5"/>{tr("登录 / 切换身份")}</Button>
   <Input className="h-8 min-w-32 flex-1" aria-label={tr("交接说明")} placeholder={tr("可选：告诉 Agent 当前页面要检查什么")} value={note} onChange={e=>setNote(e.target.value)} maxLength={1000}/>
   <Button size="sm" onClick={()=>void send("handoff",{note})}><Play className="size-3.5"/>{tr("交给 Agent")}</Button>
  </div>}
  <div className="border-t px-3 py-2 text-xs text-muted-foreground">{tr("环境空闲")}{" "}{feed.idle_minutes} {" "}{tr("分钟或任务结束后回收。浏览器请求沿用任务的采集与网络通道。")}</div>
 </section>;
}
