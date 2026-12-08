export interface BrowserTabSelection {
  environment: string;
  tabs: Record<string, string>;
}
export interface BrowserSelectionSession {
  id: string;
  loginRequested?: boolean;
  tabs: { id: string; loginRequested?: boolean }[];
}
export function emptyBrowserSelection(): BrowserTabSelection {
  return { environment: "", tabs: {} };
}
/** Only non-secret identifiers are remembered; URLs and browser state stay on the server. */
export function parseBrowserSelection(raw: string | null): BrowserTabSelection {
  try {
    const value = JSON.parse(raw ?? "null"), valid = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,80}$/.test(id);
    if (!value || !valid(value.environment) || !value.tabs || typeof value.tabs !== "object" || Array.isArray(value.tabs)) return emptyBrowserSelection();
    return { environment: value.environment, tabs: Object.fromEntries(Object.entries(value.tabs).filter(([key, id]) => valid(key) && valid(id)).slice(0, 16)) as Record<string,string> };
  } catch { return emptyBrowserSelection(); }
}
export function selectBrowserTab(previous: BrowserTabSelection, environment: string, tab?: string): BrowserTabSelection {
  if (previous.environment === environment && (!tab || previous.tabs[environment] === tab)) return previous;
  return { environment, tabs: tab ? { ...previous.tabs, [environment]: tab } : previous.tabs };
}
/** Reconcile removals, while retaining every still-valid user choice when Agent pages appear. */
export function reconcileBrowserSelection(previous: BrowserTabSelection, sessions: readonly BrowserSelectionSession[], priorSessions: readonly BrowserSelectionSession[] = []): BrowserTabSelection {
  const environment = sessions.find(session => session.id === previous.environment)
    ?? sessions.find(session => session.loginRequested) ?? sessions[0];
  const tabs: Record<string, string> = {};
  for (const session of sessions) {
    const selected = previous.tabs[session.id];
    const prior = priorSessions.find(entry => entry.id === session.id);
    const index = prior?.tabs.findIndex(tab => tab.id === selected) ?? -1;
    const next = session.tabs.find(tab => tab.id === selected)
      ?? (index >= 0 ? session.tabs[Math.min(index, session.tabs.length - 1)] : undefined)
      ?? session.tabs.find(tab => tab.loginRequested) ?? session.tabs[0];
    if (next) tabs[session.id] = next.id;
  }
  const result = { environment: environment?.id ?? "", tabs };
  return previous.environment === result.environment && Object.keys(previous.tabs).length === Object.keys(tabs).length
    && Object.entries(tabs).every(([id, tab]) => previous.tabs[id] === tab) ? previous : result;
}
