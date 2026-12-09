import { UpdateMaintenance, type UpdateOwner } from "./maintenance.ts";

/** Own cleanup as well as the admission lease. An idle session whose caller
 * forgot dispose is still reachable and can be explicitly closed for an update.
 * No counter resets, GC heuristics, task resumes, or age-based eviction. */
export class UpdateSessionLifetime {
  private cleanup?: () => Promise<void>;
  private busy?: () => boolean;
  private disposing?: Promise<void>;
  private closed = false;
  private operations = 0;
  private readonly release: () => void;
  constructor(private gate: UpdateMaintenance, private owner: UpdateOwner) {
    owner.state = "initializing";
    this.release = gate.acquire("session", owner, async () => {
      if (!this.cleanup || this.operations || this.busy?.()) return false;
      await this.dispose();
      return true;
    });
  }
  attach(busy: () => boolean, cleanup: () => Promise<void>) {
    this.busy = busy;
    this.cleanup = cleanup;
    this.owner.state = "idle";
  }
  creationFailed() { this.closed = true; this.release(); }
  async run<T>(operation: string, work: () => Promise<T>): Promise<T> {
    if (this.closed || this.disposing) throw new Error("会话已关闭");
    const release = this.gate.acquire("request", { ...this.owner, operation, state: "running" });
    this.operations++;
    this.owner.state = "running";
    try { return await work(); }
    finally {
      this.operations--;
      if (!this.disposing) this.owner.state = this.operations ? "running" : "idle";
      release();
    }
  }
  dispose(): Promise<void> {
    if (!this.disposing) {
      this.owner.state = "closing";
      this.disposing = (async () => {
        try {
          await this.cleanup?.();
          this.closed = true;
          this.release();
        } catch (error) {
          // A failed close is a visible blocker, never permission to stop a
          // session whose writes may still be outstanding.
          this.owner.state = "cleanup_failed";
          throw error;
        }
      })();
    }
    return this.disposing;
  }
}
