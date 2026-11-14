"use client";

import { useState } from "react";
import { KeyRound, LogOut, Pencil } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { SettingsPage, SettingsSection, SettingsRow } from "@/components/settings-layout";
import { useCurrentUser } from "@/hooks/use-current-user";
import { auth } from "@/lib/auth";
import { getInitials } from "@/lib/utils";
import { ChangePasswordDialog } from "../../_components/sidebar/change-password-dialog";

import {ChangeUsernameDialog} from "./change-username-dialog";

export default function AccountPage() {
  const user = useCurrentUser();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [usernameOpen,setUsernameOpen]=useState(false);
  return (
    <SettingsPage title="账户">
      <SettingsSection title="个人信息">
        <SettingsRow title="当前账户" description={user.email || undefined}>
          <Avatar className="size-8"><AvatarImage src={user.avatar || undefined} alt={user.name} /><AvatarFallback>{getInitials(user.name)}</AvatarFallback></Avatar>
          <span className="text-sm">{user.name}</span>
        </SettingsRow>
        <SettingsRow title="用户名"><span className="text-sm text-muted-foreground">{user.username}</span><Button size="sm" variant="outline" onClick={()=>setUsernameOpen(true)}><Pencil/>修改用户名</Button></SettingsRow>
      </SettingsSection>
      <SettingsSection title="登录安全">
        <SettingsRow title="登录密码"><Button size="sm" variant="outline" onClick={() => setPasswordOpen(true)}><KeyRound />修改密码</Button></SettingsRow>
        <SettingsRow title="退出登录" ><Button size="sm" variant="outline" onClick={() => { auth.clearToken(); window.location.href = "/login"; }}><LogOut />退出登录</Button></SettingsRow>
      </SettingsSection>
      <ChangeUsernameDialog open={usernameOpen} onOpenChange={setUsernameOpen} username={user.username}/>
      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </SettingsPage>
  );
}
