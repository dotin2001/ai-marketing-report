/** Commands live only in memory. Reload reads history; it cannot recover an unknown key. */
import { createExport, createVersion, retryExport, restoreVersion, versionError, type ExportDetail, type VersionCreated } from "@/lib/versions-api";
import type { Draft } from "@/lib/editor-api";

export type VersionCommand =
  | { operation: "version"; reportId: string; payload: { expected_draft_id: string; expected_draft_revision: number } }
  | { operation: "restore"; reportId: string; versionId: string; payload: { expected_draft_id: string; expected_draft_revision: number } }
  | { operation: "export"; reportId: string; versionId: string; payload: { template_version: string } }
  | { operation: "retry"; reportId: string; versionId: string; exportId: string; template: string; payload: { input_identity: string; expected_attempt_count: number } };
export type FrozenCommand = VersionCommand & { readonly key: string };
export type ActionPhase = "idle" | "pending" | "unresolved" | "acknowledged" | "conflict" | "rejected";
export class VersionAction {
  command: FrozenCommand | null = null;
  phase: ActionPhase = "idle";
  private inFlight = false;
  capture(command: VersionCommand): FrozenCommand {
    if (this.inFlight || this.phase === "unresolved") throw new Error("Resolve the original command first.");
    this.command = Object.freeze({ ...command, payload: Object.freeze({ ...command.payload }), key: crypto.randomUUID() }) as FrozenCommand;
    this.phase = "idle"; return this.command;
  }
  async send(command = this.command): Promise<VersionCreated | ExportDetail | Draft | null> {
    if (this.inFlight) return null;
    if (!command || command !== this.command || !["idle", "unresolved", "acknowledged"].includes(this.phase)) throw new Error("Use the frozen command.");
    // Acknowledged commands are never sent again as fresh intents.
    if (this.phase === "acknowledged" && command === this.command) return null;
    this.inFlight = true; this.phase = "pending";
    try {
      const c = command;
      const result = c.operation === "version" ? await createVersion(c.reportId, c.payload, c.key)
        : c.operation === "restore" ? await restoreVersion(c.reportId, c.versionId, c.payload, c.key)
        : c.operation === "export" ? await createExport(c.reportId, c.versionId, c.payload.template_version, c.key)
        : await retryExport(c.reportId, c.versionId, c.exportId, c.payload, c.key);
      if (c.operation === "retry" && (result as ExportDetail).template_version !== c.template) throw new Error("Invalid retry acknowledgement");
      this.phase = "acknowledged"; return result;
    } catch (cause) {
      const e = versionError(cause);
      this.phase = e.status === 409 ? "conflict" : e.status === 0 || e.status >= 500 ? "unresolved" : "rejected";
      throw e;
    } finally { this.inFlight = false; }
  }
  reset(): void { if (this.inFlight || this.phase === "unresolved") throw new Error("Resolve the original command first."); this.command = null; this.phase = "idle"; }
}
