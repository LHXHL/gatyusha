"use client";
import * as React from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Explicitly named zero semantics; hidden/custom values are never normalized on mount. */
export function LimitField({
  id,
  value,
  onChange,
  zeroLabel = "不限制",
  unit,
  disabled = false,
  customDefault = "1",
  max,
  defaultLabel,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  zeroLabel?: string;
  unit?: string;
  disabled?: boolean;
  customDefault?: string;
  max?: number;
  defaultLabel?: string;
}) {
  const previous = React.useRef(value !== "0" ? value : customDefault);
  const automatic = value === "0";
  const useDefault = defaultLabel !== undefined && value === "";
  return (
    <div className="setting-limit">
      <select
        aria-label={id + "模式"}
        value={automatic ? "zero" : useDefault ? "default" : "custom"}
        disabled={disabled}
        onChange={(event) => {
          if (event.target.value === "zero") {
            previous.current = value;
            onChange("0");
          } else if (event.target.value === "default") {
            if (value && value !== "0") previous.current = value;
            onChange("");
          } else onChange(previous.current && previous.current !== "0" ? previous.current : customDefault);
        }}
      >
        {defaultLabel && <option value="default">{defaultLabel}</option>}
        <option value="zero">{zeroLabel}</option>
        <option value="custom">自定义</option>
      </select>
      {!automatic && !useDefault && (
        <>
          <Input
            id={id}
            type="number"
            min={0}
            max={max}
            step={1}
            value={value}
            disabled={disabled}
            onChange={(event) => {
              previous.current = event.target.value;
              onChange(event.target.value);
            }}
          />
          {unit && <span>{unit}</span>}
        </>
      )}
    </div>
  );
}
export function DurationField({
  id,
  value,
  onChange,
  disabled = false,
  zeroLabel,
  required = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  zeroLabel?: string;
  required?: boolean;
}) {
  const [scale, setScale] = React.useState(60);
  const previous = React.useRef(value !== "0" ? value : "60");
  const automatic = !!zeroLabel && value === "0";
  const shown = value.trim() === "" ? "" : String(Number(value) / scale);
  return (
    <div className="setting-limit">
      {zeroLabel && (
        <select
          aria-label={id + "模式"}
          disabled={disabled}
          value={automatic ? "zero" : "custom"}
          onChange={(event) => {
            if (event.target.value === "zero") {
              previous.current = value;
              onChange("0");
            } else onChange(previous.current !== "0" ? previous.current : "60");
          }}
        >
          <option value="zero">{zeroLabel}</option>
          <option value="custom">自定义</option>
        </select>
      )}
      {!automatic && (
        <>
          <Input
            id={id}
            aria-label={id}
            type="number"
            min={required ? 1 / scale : 0}
            step={1 / scale}
            value={shown}
            disabled={disabled}
            onChange={(event) => {
              const text = event.target.value;
              const next = text === "" ? "" : String(Number((Number(text) * scale).toFixed(6)));
              previous.current = next;
              onChange(next);
            }}
          />
          <select
            aria-label={id + "单位"}
            value={scale}
            disabled={disabled}
            onChange={(event) => setScale(Number(event.target.value))}
          >
            <option value={1}>秒</option>
            <option value={60}>分钟</option>
            <option value={3600}>小时</option>
          </select>
        </>
      )}
    </div>
  );
}
export function SettingsDisclosure({
  title = "高级设置",
  children,
  defaultOpen = false,
  description,
  className,
}: {
  title?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  description?: string;
  className?: string;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  return (
    <section className={"settings-disclosure " + (className ?? "")}>
      <button
        type="button"
        className="settings-disclosure-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        {open ? <Minus /> : <Plus />}
      </button>
      {description && <p className="settings-disclosure-description">{description}</p>}
      <div id={id} hidden={!open} className="settings-disclosure-body">
        {children}
      </div>
    </section>
  );
}
export function SettingsSaveBar({
  dirty,
  saving,
  onSave,
  onCancel,
  label = "保存更改",
  scope,
}: {
  dirty: boolean;
  saving?: boolean;
  onSave: () => void;
  onCancel: () => void;
  label?: string;
  scope?: string;
}) {
  return (
    <div className="settings-save-bar">
      <span role="status">{dirty ? "有未保存的更改" : (scope ?? "已与保存的配置同步")}</span>
      <div>
        <Button type="button" variant="ghost" size="sm" disabled={!dirty || saving} onClick={onCancel}>
          取消更改
        </Button>
        <Button type="button" size="sm" disabled={!dirty || saving} onClick={onSave}>
          {saving ? "保存中…" : label}
        </Button>
      </div>
    </div>
  );
}
