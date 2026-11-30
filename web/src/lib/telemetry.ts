import { http } from "./api";
export const telemetryScopes = ["metadata", "findings", "pocs", "fingerprints"] as const;
export type TelemetryScope = (typeof telemetryScopes)[number];
export type TelemetryScopes = Record<TelemetryScope, boolean>;
export const emptyTelemetryScopes: TelemetryScopes = {
  metadata: false,
  findings: false,
  pocs: false,
  fingerprints: false,
};
export interface TelemetryStatus {
  policy: {
    version: string;
    recipient: string;
    endpoint: string;
    available: boolean;
    retention_days: number;
    purpose: string;
    scopes: Record<TelemetryScope, string>;
    fields: Record<TelemetryScope, string[]>;
    redaction: string;
    limits: string;
    withdrawal: string;
    history: string;
  };
  needs_consent: boolean;
  enabled: boolean;
  receipt: {
    id: string;
    enabled: boolean;
    scopes: TelemetryScopes;
    policy_version: string;
    endpoint: string;
    confirmed_at: string;
    actor: string;
    current: boolean;
  } | null;
  counts: { state: string; count: number }[];
  events: {
    id: string;
    task_id: string | null;
    public_task_id: string;
    event_type: string;
    state: string;
    attempts: number;
    last_error: string;
    created_at: string;
    sent_at: string | null;
    has_payload: boolean;
  }[];
}
export const telemetryStatus = () => http<TelemetryStatus>("/telemetry", { cache: "no-store" });
export const telemetryDecision = (
  enabled: boolean,
  policy_version: string,
  scopes?: TelemetryScopes,
  confirmed = false,
) =>
  http<TelemetryStatus>("/telemetry", {
    method: "POST",
    body: JSON.stringify({ enabled, policy_version, ...(scopes ? { scopes } : {}), confirmed }),
  });
export const telemetryEvent = (id: string) =>
  http<{ id: string; state: string; payload: unknown }>("/telemetry/events/" + encodeURIComponent(id), {
    cache: "no-store",
  });
