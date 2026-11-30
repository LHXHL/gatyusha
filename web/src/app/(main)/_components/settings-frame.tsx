"use client";
import type {ReactNode} from "react";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {settingsItems} from "@/navigation/sidebar/sidebar-items";
export function SettingsFrame({children}:{children:ReactNode}){
 const path=usePathname().replace(/\/+$/,"");
 return <div className="settings-frame">
  <nav className="settings-navigation" aria-label="设置分类">
   <h1>设置</h1>
   {settingsItems.map(group=><section key={group.id} aria-label={group.label}>
    <h2>{group.label}</h2>
    {group.items.flatMap(item=>item.subItems?item.subItems:[item]).map(item=>{
     const active=path===item.url || path.startsWith(item.url+"/"),Icon=item.icon;
     return <Link prefetch={false} key={item.id} href={item.url} aria-current={active?"page":undefined}>{Icon&&<Icon aria-hidden="true"/>}<span>{item.title}</span></Link>;
    })}
   </section>)}
  </nav>
  <div className="settings-frame-content">{children}</div>
 </div>;
}
