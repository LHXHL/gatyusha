"use client";
import { SettingsPage, SettingsSection, SettingsRow } from "@/components/settings-layout";
import { AppearancePreferences } from "../../_components/sidebar/layout-controls";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CHAT_SEND_MODE_OPTIONS, type ChatSendMode, setChatSendMode, useChatSendMode } from "@/lib/chat-send-mode";
export default function AppearancePage() {
  const sendMode = useChatSendMode();
  return (
    <SettingsPage title="交互与外观">
      <p className="settings-context">这些偏好立即应用于当前浏览器。</p>
      <SettingsSection title="消息交互">
        <SettingsRow title="消息发送方式" htmlFor="chat-send-mode">
          <Select value={sendMode} onValueChange={(value) => setChatSendMode(value as ChatSendMode)}>
            <SelectTrigger id="chat-send-mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHAT_SEND_MODE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>
      <AppearancePreferences />
    </SettingsPage>
  );
}
