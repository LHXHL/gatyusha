"use client";
import {useState} from "react";
import {Eye,EyeOff,ArrowUp} from "lucide-react";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";

export function PasswordField({id,label,value,onChange,autoComplete="current-password",autoFocus=false,disabled=false,invalid=false,placeholder="请输入登录密码"}:{
 id:string;label:string;value:string;onChange:(value:string)=>void;autoComplete?:"current-password"|"new-password";autoFocus?:boolean;disabled?:boolean;invalid?:boolean;placeholder?:string;
}){
 const [visible,setVisible]=useState(false),[caps,setCaps]=useState(false);
 return <div className="gatyusha-entry-field">
  <Label htmlFor={id}>{label}</Label>
  <div className="gatyusha-entry-input">
   <Input id={id} name={id} type={visible?"text":"password"} value={value} onChange={e=>onChange(e.target.value)}
    autoComplete={autoComplete} autoFocus={autoFocus} disabled={disabled} required aria-invalid={invalid}
    aria-describedby={caps?id+"-caps":undefined} placeholder={placeholder}
    onKeyDown={e=>setCaps(e.getModifierState("CapsLock"))} onKeyUp={e=>setCaps(e.getModifierState("CapsLock"))} onBlur={()=>setCaps(false)}/>
   <button type="button" className="gatyusha-entry-reveal" aria-label={(visible?"隐藏":"显示")+label} aria-pressed={visible} disabled={disabled}
    onMouseDown={e=>e.preventDefault()} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff/>:<Eye/>}</button>
  </div>
  {caps&&<p id={id+"-caps"} className="gatyusha-entry-caps" role="status"><ArrowUp/>大写锁定已开启</p>}
 </div>;
}
