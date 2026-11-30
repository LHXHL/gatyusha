"use client";
import {useCallback,useEffect,useState} from "react";
import {Button} from "@/components/ui/button";
import {windowsPost,windowsRequest,windowsUUID} from "@/lib/windows";

const valueText=(v:any)=>!v?"尚未读取":!v.exists?"原配置项不存在":v.value===0?"管理员提权免确认（0）":`需要系统确认（原值 ${v.value}）`;
const stateText:Record<string,string>={queued:"等待连接器执行",dispatched:"已发送，等待回执",running:"正在执行并核验",succeeded:"执行成功，已回读核验",failed:"执行失败",cancelled:"已取消",unknown_outcome:"结果待确认，请刷新状态核对"};
export function WindowsUacPolicy({device,onClose}:{device:any;onClose:()=>void}){
 const [data,setData]=useState<any>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[submitted,setSubmitted]=useState("");
 const [confirm,setConfirm]=useState<{action:"enable"|"restore";revision:string;key:string}|null>(null);
 const refresh=useCallback(async()=>{try{setData(await windowsRequest(`/api/windows/devices/${device.id}/uac`));}catch(e){setError(String(e));}},[device.id]);
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),2000);return()=>clearInterval(timer);},[refresh]);
 const current=data?.current,backup=current?.backup;
 const pending=data?.history?.some((o:any)=>["queued","dispatched","running"].includes(o.state));
 const ready=data?.supported&&data?.online&&current?.state==="available"&&current?.can_configure&&!pending&&!busy;
 const ask=(action:"enable"|"restore")=>{setError("");setConfirm({action,revision:current.revision,key:windowsUUID()});};
 const send=async()=>{
  if(!confirm||busy)return;setBusy(true);setError("");
  try{const result=await windowsPost(`/api/windows/devices/${device.id}/uac`,{action:confirm.action,request_key:confirm.key,expected_revision:confirm.revision});setSubmitted(result.operation_id);setConfirm(null);await refresh();}
  catch(e){setError(String(e));}finally{setBusy(false);}
 };
 const download=()=>{const blob=new Blob([JSON.stringify({device:{id:device.id,name:device.name},exported_at:new Date().toISOString(),...data},null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`windows-uac-${device.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
 return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4"><div role="dialog" aria-modal="true" aria-label="管理员提权免确认" className="mx-auto max-w-3xl space-y-5 rounded-lg border bg-background p-5">
  <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">管理员提权免确认 · {device.name}</h2><Button variant="outline" disabled={busy} onClick={onClose}>关闭</Button></div>
  <p className="text-sm text-muted-foreground">开启后，这台测试机的管理员账号运行需要提权的程序时将不再弹出确认框，其他程序也受影响。标准用户仍需管理员凭据。首次开启自动保存原配置，可随时从这里恢复。</p>
  {error&&<p role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">{error}</p>}
  {!data?<p>正在读取Windows配置…</p>:<>
   {!data.supported&&<p className="rounded border p-3 text-sm">请下载并更新到Windows连接器1.4.0或更新版本，再以管理员身份运行连接器。</p>}
   {!data.online&&<p className="text-sm">连接器离线，当前显示最后一次报告；上线后才能更改配置。</p>}
   {current?.state==="available"?<div className="space-y-2 rounded border p-3 text-sm">
    <p>Windows报告状态：<strong>{!current.uac_enabled?"系统UAC已关闭":current.automatic_approval?"管理员提权免确认已开启":"管理员提权免确认未开启"}</strong></p>
    <p>当前配置：{valueText(current.value)}</p>
    <p>原配置备份：{backup?valueText(backup.original):"尚无备份（首次开启时保存）"}</p>
    {backup&&<p>首次备份时间：{new Date(backup.capturedAt).toLocaleString()}</p>}
    {backup?.original?.value===0&&<p>原配置本身已免确认，恢复原配置后仍会保持免确认。</p>}
    <p className="text-muted-foreground">最后读取：{current.observed_at?new Date(current.observed_at).toLocaleString():"未知"}</p>
   </div>:data.supported&&<p className="text-sm">暂时无法读取Windows配置：{current?.error??"等待连接器报告"}</p>}
   {data.supported&&current?.state==="available"&&!current.can_configure&&<p className="text-sm">请在Windows上以管理员身份运行连接器后再操作；页面不会自行获取管理员权限。</p>}
   <div className="flex flex-wrap gap-2">
    <Button disabled={!ready||!current?.uac_enabled||!!current?.automatic_approval} onClick={()=>ask("enable")}>开启免确认</Button>
    <Button variant="outline" disabled={!ready||!backup} onClick={()=>ask("restore")}>恢复原配置</Button>
    <Button variant="outline" disabled={busy} onClick={()=>void refresh()}>刷新状态</Button>
    <Button variant="outline" onClick={download}>导出配置记录</Button>
   </div>
   {!backup&&<p className="text-xs text-muted-foreground">没有备份时无法恢复；不会猜测原配置值。</p>}
   {submitted&&<p role="status" className="text-sm">操作已提交：{stateText[data.history?.find((o:any)=>o.id===submitted)?.state]??"等待设备回执"}。以Windows报告状态为准。</p>}
   <p className="text-xs text-muted-foreground">此设置影响后续提权。已经显示的UAC确认框仍需在本机或您自己的RDP会话中处理一次。</p>
   <div className="space-y-2"><h3 className="font-medium">配置操作记录</h3>{!data.history?.length&&<p className="text-sm text-muted-foreground">暂无操作记录，打开此页面不会更改配置。</p>}{data.history?.map((o:any)=><div key={o.id} className="space-y-1 rounded border p-3 text-xs"><p>{o.kind==="uac.enable"?"开启免确认":"恢复原配置"} · {stateText[o.state]??o.state} · Web</p><p>{new Date(o.created_at).toLocaleString()} · {o.id}</p><p>操作前：{valueText(o.before_state?.value)}；回读：{valueText(o.result?.after?.value)}</p>{o.error_code&&<p className="text-destructive">{o.error_code}</p>}</div>)}</div>
  </>}
  {confirm&&<div role="alertdialog" aria-modal="true" aria-label={confirm.action==="enable"?"确认开启免确认":"确认恢复原配置"} className="space-y-3 rounded border border-primary p-4"><h3 className="font-medium">{confirm.action==="enable"?"确认开启这台测试机的管理员提权免确认？":"确认恢复首次开启前的原配置？"}</h3><p className="text-sm">{confirm.action==="enable"?"这会影响整台机器的管理员提权，其他程序也无需确认。首次保存的原配置不会被后续操作覆盖。":`将精确恢复：${valueText(backup?.original)}。恢复记录会独立保留。`}</p><div className="flex gap-2"><Button disabled={busy} onClick={()=>void send()}>{busy?"正在提交…":confirm.action==="enable"?"确认开启":"确认恢复"}</Button><Button variant="outline" disabled={busy} onClick={()=>{setConfirm(null);setError("");}}>取消</Button></div></div>}
 </div></div>;
}
