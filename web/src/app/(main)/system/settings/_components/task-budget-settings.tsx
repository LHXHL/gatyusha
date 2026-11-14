"use client";

import * as React from "react";
import {toast} from "sonner";
import {SettingsRow, SettingsSection} from "@/components/settings-layout";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Switch} from "@/components/ui/switch";
import {api} from "@/lib/api";
import type {TaskEfficiencySettings} from "@/lib/types";

const fields = [
  ["maxActiveSeconds", "任务运行时长", "分钟", 60],
  ["maxModelCalls", "模型调用次数", "次", 1],
  ["maxTotalTokens", "总 Token", "Token", 1],
  ["maxOutputTokens", "输出 Token", "Token", 1],
  ["plannerRunSeconds", "单次规划时长", "分钟", 60],
  ["plannerMaxTurns", "单次规划轮数", "轮", 1],
  ["reviewSeconds", "进展检查间隔", "分钟", 60],
  ["idleSeconds", "无进展等待时间", "分钟", 60],
  ["emptyRounds", "连续无进展轮数", "轮", 1],
] as const;

export function TaskBudgetSettings({value, onSaved}: {value?: TaskEfficiencySettings; onSaved: (value: TaskEfficiencySettings) => void}) {
  const [inputs, setInputs] = React.useState<Record<string, string>>({});
  const [enabled, setEnabled] = React.useState(true);
  const [batchTimeout,setBatchTimeout]=React.useState("30");
  React.useEffect(()=>{api.settings().then(v=>setBatchTimeout(String((v.batch_task_timeout_seconds??1800)/60))).catch(()=>{});},[]);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (!value) return;
    setEnabled(value.enabled);
    setInputs(Object.fromEntries(fields.map(([key,,, scale]) => [key, String(value[key] / scale)])));
  }, [value]);
  if (!value) return null;
  const save = async () => {
    const next = {...value, enabled};
    for (const [key, title,, scale] of fields) {
      const raw = inputs[key] ?? "", n = Number(raw) * scale;
      if (!raw.trim() || !Number.isFinite(n) || n < 0 || !Number.isSafeInteger(Math.round(n)) || Math.abs(n - Math.round(n)) > 0.000001) {
        toast.error(`${title}请输入非负数，时间精确到秒，次数与 Token 使用整数`); return;
      }
      next[key] = Math.round(n);
    }
    const batchSeconds=Number(batchTimeout)*60;
    if(!Number.isSafeInteger(batchSeconds)||batchSeconds<60||batchSeconds>86400){toast.error("批量任务默认超时为 1–1440 分钟，精确到秒");return;}
    setSaving(true);
    try {
      const result = await api.setSettings({task_efficiency: next,batch_task_timeout_seconds:batchSeconds});
      if (result.task_efficiency) onSaved(result.task_efficiency);
      toast.success("已保存。任务预算在下一次检查生效，规划限制在下一次运行生效。");
    } catch (e) { toast.error("保存失败：" + (e as Error).message); }
    finally { setSaving(false); }
  };
  return <SettingsSection title="任务预算与进展">

    <SettingsRow title="批量任务默认超时" htmlFor="batch-default-timeout" ><Input id="batch-default-timeout" type="number" min={1} max={1440} step="any" className="w-36" value={batchTimeout} disabled={saving} onChange={e=>setBatchTimeout(e.target.value)}/><span className="text-muted-foreground text-sm">分钟</span></SettingsRow>
    {fields.map(([key, title, unit]) => <SettingsRow key={key} title={title} htmlFor={`budget-${key}`} description={
      key === "maxActiveSeconds" ? "累计活跃时间，不计等待审批。" :
      key === "maxTotalTokens" ? "输入、输出及缓存 Token 合计；按已完成调用计量。" :
      key === "plannerRunSeconds" || key === "plannerMaxTurns" ? "仅限制单次规划，不限制任务总轮数。" :
      key === "reviewSeconds" ? "保存进展检查点，持续执行；不会仅因到点而暂停。" :
      key === "idleSeconds" || key === "emptyRounds" ? "无待执行工作时，两项同时满足才暂停；0 关闭该检查。" : undefined}>
      <Input id={`budget-${key}`} type="number" min={0} step={unit === "分钟" ? "any" : 1} className="w-36" value={inputs[key] ?? ""} disabled={saving} onChange={e => setInputs(v => ({...v, [key]: e.target.value}))}/>
      <span className="text-muted-foreground text-sm">{unit}</span>
    </SettingsRow>)}
    <SettingsRow title="自动停滞保护" htmlFor="budget-enabled" >
      <Switch id="budget-enabled" checked={enabled} disabled={saving} onCheckedChange={setEnabled}/>
    </SettingsRow>
    <SettingsRow title="保存预算" >
      <Button size="sm" disabled={saving} onClick={save}>{saving ? "保存中…" : "保存"}</Button>
    </SettingsRow>
  </SettingsSection>;
}
