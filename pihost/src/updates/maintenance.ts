import { readFileSync } from "node:fs";
import path from "node:path";

const terminal = new Set(["completed", "failed", "cancelled", "rolled_back", "idle"]);
const cutover = new Set(["backing_up", "restarting", "restoring"]);

export interface UpdateOwner {
  task_id?: number;
  worker?: string;
  operation?: string;
  state?: string;
}
type Occupant = { kind: "session" | "request"; owner: UpdateOwner; started: number; drain?: () => Promise<boolean> };

/** A short admission barrier, acquired only after work has drained naturally. */
export class UpdateMaintenance {
  private occupants = new Map<number, Occupant>();
  private sequence = 0;
  private lease: { job: string; until: number; ready: boolean } | undefined;
  private preparing: { job: string; result: Promise<boolean> } | undefined;
  constructor(private readonly readJob: () => { phase?: string; id?: string; updated_at?: number } = () => ({})) {}
  blocked(): boolean {
    let state: ReturnType<UpdateMaintenance["readJob"]> = {};
    try {
      state = this.readJob();
    } catch {}
    if (
      this.lease &&
      (this.lease.until < Date.now() || (state.id === this.lease.job && terminal.has(state.phase ?? "")))
    )
      this.lease = undefined;
    // New processes stay read-only while migration verification or recovery is in progress.
    return !!this.lease || (cutover.has(state.phase ?? "") && Date.now() - (state.updated_at ?? 0) * 1000 < 7_200_000);
  }
  acquire(kind: "session" | "request", owner: UpdateOwner = {}, drain?: () => Promise<boolean>): () => void {
    if (this.blocked()) throw Object.assign(new Error("版本切换中，请稍后重试"), { status: 503 });
    const id = ++this.sequence;
    this.occupants.set(id, { kind, owner, started: Date.now(), drain });
    return () => { this.occupants.delete(id); };
  }
  diagnostics() {
    const entries = [...this.occupants];
    return {
      sessions: entries.filter(([, entry]) => entry.kind === "session").length,
      requests: entries.filter(([, entry]) => entry.kind === "request").length,
      blockers: entries.slice(0, 32).map(([id, entry]) => ({ id, kind: entry.kind,
        age_ms: Math.max(0, Date.now() - entry.started),
        task_id: entry.owner.task_id, worker: entry.owner.worker?.slice(0, 80),
        operation: entry.owner.operation?.slice(0, 120), state: entry.owner.state,
      })),
    };
  }
  prepare(job: string, idle: () => Promise<boolean>): Promise<boolean> {
    // An overlapping prepare must await the *result*, not mistake a provisional
    // admission lease for successful task checks or completed session cleanup.
    if (this.preparing) return this.preparing.job === job ? this.preparing.result : Promise.resolve(false);
    this.blocked();
    if (this.lease?.job === job && this.lease.ready) {
      this.lease.until = Date.now() + 60_000;
      return Promise.resolve(true);
    }
    if (this.blocked() || [...this.occupants.values()].some(entry => entry.kind === "request" || !entry.drain))
      return Promise.resolve(false);
    const lease = { job, until: Date.now() + 60_000, ready: false };
    this.lease = lease;
    let resolve!: (ready: boolean) => void, reject!: (error: unknown) => void;
    const result = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; });
    this.preparing = { job, result };
    void this.finishPrepare(lease, idle).then(
      ready => { this.preparing = undefined; resolve(ready); },
      error => { this.preparing = undefined; reject(error); },
    );
    return result;
  }
  private async finishPrepare(lease: NonNullable<UpdateMaintenance["lease"]>, idle: () => Promise<boolean>) {
    try {
      if (!await idle()) return false;
      for (const entry of [...this.occupants.values()]) {
        this.blocked();
        if (this.lease !== lease) return false;
        try {
          if (!entry.drain || !await entry.drain()) return false;
        } catch {
          entry.owner.state = "cleanup_failed";
          return false;
        }
      }
      this.blocked();
      if (this.lease !== lease || this.occupants.size) return false;
      lease.ready = true;
      return true;
    } finally {
      if (!lease.ready && this.lease === lease) this.lease = undefined;
    }
  }
}

export const updateMaintenance = new UpdateMaintenance(() => {
  const socket = process.env.GATYUSHA_UPDATE_SOCKET;
  return socket ? JSON.parse(readFileSync(path.join(path.dirname(socket), "job.json"), "utf8")) : {};
});
