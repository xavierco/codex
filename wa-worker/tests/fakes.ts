import { courtesyDecision } from "../src/parser.js";
import type { Sender } from "../src/dispatcher.js";
import type { OutboundJob, SessionPatch, SessionRow, Store } from "../src/store.js";

export const baseSession = (clinic_id: string, o: Partial<SessionRow> = {}): SessionRow => ({
  clinic_id, state: "connected", phone: null, last_connected_at: null, enabled: true, dry_run: true,
  max_per_hour: 25, max_per_day: 120, window_start_hour: 8, window_end_hour: 20, last_error: null, ...o,
});

export type FakeJob = OutboundJob & { optIn: boolean; status: string };

/** Almacén en memoria con las mismas garantías de aislamiento por clinic_id que el real. */
export class FakeStore implements Store {
  sessions = new Map<string, SessionRow>();
  jobs: FakeJob[] = [];
  optouts = new Set<string>();
  dispatch: { clinic_id: string; at: Date; mode: string }[] = [];
  inbound = new Set<string>();
  now = new Date();

  addJob(clinic_id: string, id: string, o: Partial<FakeJob> = {}) {
    this.jobs.push({ id, clinic_id, kind: "r24", to_phone: "584141234567", name: "Ana", clinic_name: "Consultorio", starts_at: new Date(Date.now() + 24 * 3_600_000), attempts: 0, optIn: true, status: "queued", ...o });
  }
  async getSession(id: string) { return this.sessions.get(id) ?? null; }
  async ensureSession(id: string) { if (!this.sessions.has(id)) this.sessions.set(id, baseSession(id, { state: "disconnected", enabled: false })); return this.sessions.get(id)!; }
  async patchSession(id: string, p: SessionPatch) { Object.assign(this.sessions.get(id)!, p); }
  async listEnabledClinics() { return [...this.sessions.values()].filter((s) => s.enabled).map((s) => s.clinic_id); }
  async countDispatched(id: string, since: Date) { return this.dispatch.filter((d) => d.clinic_id === id && d.at > since).length; }
  async claimNext(id: string) {
    const j = this.jobs.find((x) => x.clinic_id === id && x.status === "queued" && x.optIn && !this.optouts.has(x.to_phone));
    if (!j) return null;
    j.status = "sending"; j.attempts++;
    return j;
  }
  async stillAllowed(job: OutboundJob) { const j = this.jobs.find((x) => x.id === job.id)!; return j.optIn && !this.optouts.has(j.to_phone); }
  async markSimulated(job: OutboundJob) { this.jobs.find((x) => x.id === job.id)!.status = "skipped"; this.dispatch.push({ clinic_id: job.clinic_id, at: this.now, mode: "dry_run" }); }
  async markSent(job: OutboundJob) { this.jobs.find((x) => x.id === job.id)!.status = "sent"; this.dispatch.push({ clinic_id: job.clinic_id, at: this.now, mode: "live" }); }
  async markFailedOrRetry(job: OutboundJob) { const j = this.jobs.find((x) => x.id === job.id)!; j.status = j.attempts >= 3 ? "failed" : "queued"; return j.attempts >= 3 ? "failed" as const : "retry" as const; }
  async release(job: OutboundJob) { this.jobs.find((x) => x.id === job.id)!.status = "queued"; }
  async markSkipped(job: OutboundJob) { this.jobs.find((x) => x.id === job.id)!.status = "skipped"; }
  async registerOptOut(clinic_id: string, phone: string) { this.optouts.add(phone); for (const j of this.jobs) if (j.clinic_id === clinic_id && j.to_phone === phone) j.optIn = false; }
  async applyReply() { return "inactive" as const; }
  /** Lo que el bot ya dijo (por teléfono), para la cortesía. */
  said: { clinic_id: string; phone: string; kind: string }[] = [];
  courtesy = new Set<string>();
  async applyCourtesy(clinic_id: string, key: string, phone: string, _at: Date, answers: boolean) {
    const mine = this.said.filter((s) => s.clinic_id === clinic_id && s.phone === phone);
    const decision = courtesyDecision({ lastKind: mine.at(-1)?.kind ?? null, thanked: mine.some((s) => s.kind === "ack_thanks"), manual: false, answers });
    if (decision === "pass") return "pass" as const;
    if (this.courtesy.has(`${clinic_id}:${key}`)) return "duplicate" as const;
    this.courtesy.add(`${clinic_id}:${key}`);
    if (decision === "silent") return "silent" as const;
    this.said.push({ clinic_id, phone, kind: "ack_thanks" });
    return "replied" as const;
  }
  manual: { clinic_id: string; phone: string }[] = [];
  async registerManual(clinic_id: string, _id: string, phone: string) { this.manual.push({ clinic_id, phone }); }
  async registerInbound(clinic_id: string, key: string) { const k = `${clinic_id}:${key}`; if (this.inbound.has(k)) return false; this.inbound.add(k); return true; }
}

export class FakeSender implements Sender {
  sent: { clinic: string; phone: string; text: string }[] = [];
  connected = new Set<string>();
  failWith?: string;
  isConnected(c: string) { return this.connected.has(c); }
  async sendText(clinic: string, phone: string, text: string) {
    if (this.failWith) throw new Error(this.failWith);
    this.sent.push({ clinic, phone, text });
    return { id: `id${this.sent.length}` };
  }
}
