"use client";
import { Volume2 } from "lucide-react";

import { useFindingAlerts } from "@/components/finding-alert-provider";
import { SettingsRow, SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

export function FindingAlertPreferences() {
  const { state, preferences, enableSound, preview, soundReady } = useFindingAlerts();
  return (
    <SettingsSection title="站内提醒">
      <SettingsRow title="新发现提醒" >
        <Switch checked={state.page} onCheckedChange={(page) => preferences({ page })} aria-label="新发现页面提醒" />
      </SettingsRow>
      <SettingsRow title="提醒声音" description={state.sound && !soundReady ? "点击试听激活声音。" : undefined}>
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => void preview()}>
            <Volume2 className="size-3.5" />
            试听
          </Button>
          <Switch checked={state.sound} onCheckedChange={(on) => void enableSound(on)} aria-label="新发现声音提醒" />
        </div>
      </SettingsRow>
      <SettingsRow title="音量" htmlFor="finding-alert-volume">
        <input
          id="finding-alert-volume"
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={state.volume}
          onChange={(event) => preferences({ volume: Number(event.target.value) })}
          className="w-40 accent-primary"
        />
      </SettingsRow>
      <SettingsRow title="响铃等级">
        <Select value={state.minSound} onValueChange={(minSound) => preferences({ minSound })}>
          <SelectTrigger className="w-40" aria-label="响铃等级">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部等级</SelectItem>
            <SelectItem value="medium">中危及以上</SelectItem>
            <SelectItem value="high">高危及以上</SelectItem>
            <SelectItem value="critical">仅严重</SelectItem>
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
