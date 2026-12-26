import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetFailures, runCycle, type Deps } from "../src/dispatcher.js";
import { POLL_OPTIONS, votedOption } from "../src/polls.js";
import { SessionManager, type SocketBundle } from "../src/sessions.js";
import type { NewPoll, PollRow } from "../src/store.js";
import { FakeStore, baseSession } from "./fakes.js";

const hash = (name: string) => createHash("sha256").update(name).digest();
const vote = (name: string, from = "584141234567@s.whatsapp.net") => ({
  pollUpdateMessageKey: { remoteJid: from, fromMe: false, id: "v1" }, vote: { selectedOptions: [hash(name)] }, senderTimestampMs: Date.now(),
});

class PollStore extends FakeStore {
  polls: NewPoll[] = [];
  votes: string[] = [];
  down: string[] = [];
  async savePoll(p: NewPoll) { this.polls.push(p); }
  async findPoll(_c: string, id: string): Promise<PollRow | null> {
    return id === "poll1" ? { id: "p", phone: "584141234567", chatJid: "584141234567@s.whatsapp.net", appointmentId: "a1", secretB64: "", options: [...POLL_OPTIONS], handled: this.votes.length > 0 } : null;
  }
  async applyPollVote(_c: string, _p: PollRow, option: string) { this.votes.push(option); return "handled" as const; }
  async markDisconnected(_c: string, reason: string) { this.down.push(reason); }
}

let store: PollStore; let mgr: SessionManager; let h: Record<string, (d: any) => void>; let sent: any[]; let failPoll: boolean; let logs: string[];
const tick = () => new Promise((r) => setTimeout(r, 10));
const deps = (): Deps => ({ store, sender: mgr, now: () => new Date("2026-03-10T15:00:00Z"), sleep: async () => {}, random: () => 0.5, log: (e) => { logs.push(e); } });

beforeEach(async () => {
  resetFailures();
  store = new PollStore(); sent = []; logs = []; failPoll = false; h = {};
  mgr = new SessionManager({
    store, root: mkdtempSync(path.join(tmpdir(), "wa-polls-")), log: () => {}, random: () => 0.5, sleep: async () => {},
    factory: async (): Promise<SocketBundle> => ({
      sock: {
        ev: { on: (e, cb) => { h[e] = cb; } },
        sendMessage: async (_jid: string, content: any) => {
          if (content.poll && failPoll) throw new Error("boom 584141234567");
          sent.push(content);
          return { key: { id: content.poll ? "poll1" : "text1" } };
        },
        logout: async () => {}, end: () => {}, user: { id: "584140000000@s.whatsapp.net" },
      },
      saveCreds: async () => {}, paired: () => true,
    }),
  });
  store.sessions.set("A", baseSession("A", { state: "connected", dry_run: false, use_polls: true }));
  await mgr.start("A");
  h["connection.update"]({ connection: "open" });
  await tick();
});
afterEach(async () => { await mgr.shutdown(); });

describe("encuestas", () => {
  it("tras el recordatorio envía la encuesta y la registra", async () => {
    store.addJob("A", "j1", { appointment_id: "a1" });
    await runCycle("A", deps());
    expect(sent).toHaveLength(2);
    expect(sent[1].poll).toMatchObject({ name: "¿Confirma su asistencia?", values: [...POLL_OPTIONS], selectableCount: 1 });
    expect(store.polls[0]).toMatchObject({ waMessageId: "poll1", appointmentId: "a1", phone: "584141234567" });
    expect(Buffer.from(store.polls[0].secretB64, "base64")).toHaveLength(32);
  });
  it("si la encuesta falla, el recordatorio queda enviado y el registro no lleva datos", async () => {
    failPoll = true;
    store.addJob("A", "j1", { appointment_id: "a1" });
    const r = await runCycle("A", deps());
    expect(r).toMatchObject({ sent: 1, failed: 0 });
    expect(store.jobs[0].status).toBe("sent");
    expect(store.polls).toHaveLength(0);
    expect(logs).toContain("poll_error");
  });
  it("apagadas, o en mensajes que no son recordatorio, no hay encuesta", async () => {
    store.sessions.get("A")!.use_polls = false;
    store.addJob("A", "j1", { appointment_id: "a1" });
    await runCycle("A", deps());
    expect(sent).toHaveLength(1);
  });
  it("traduce el voto a la opción; sin voto no hace nada", () => {
    for (const o of POLL_OPTIONS) expect(votedOption(vote(o))).toBe(o);
    expect(votedOption({ ...vote("x"), vote: { selectedOptions: [] } })).toBeNull();
    expect(votedOption(vote("otra cosa"))).toBeNull();
  });
  it("resuelve el voto del paciente una sola vez e ignora el de otro número", async () => {
    const update = (v: unknown) => h["messages.update"]([{ key: { id: "poll1" }, update: { pollUpdates: [v] } }]);
    update(vote("Reprogramar", "584249999999@s.whatsapp.net"));
    await tick();
    expect(store.votes).toEqual([]);
    update(vote("Confirmar cita"));
    await tick();
    update(vote("Cancelar cita"));
    await tick();
    expect(store.votes).toEqual(["Confirmar cita"]);
  });
});

describe("desconexión", () => {
  const close = (statusCode: number) => h["connection.update"]({ connection: "close", lastDisconnect: { error: { output: { statusCode } } } });
  it("anota la caída y la limpia al reconectar", async () => {
    close(500); await tick();
    expect(store.down).toEqual(["cierre_500"]);
    await mgr.regenerateQr("A");
    Object.assign(store.sessions.get("A")!, { disconnected_at: new Date(), disconnect_reason: "cierre_500" });
    h["connection.update"]({ connection: "open" }); await tick();
    expect(store.sessions.get("A")).toMatchObject({ disconnected_at: null, disconnect_reason: null });
  });
  it("sesión cerrada desde el teléfono se anota; «Desconectar» no", async () => {
    close(401); await tick();
    expect(store.down).toEqual(["sesion_cerrada"]);
    store.down.length = 0;
    await mgr.regenerateQr("A");
    await mgr.disconnect("A");
    expect(store.down).toEqual([]);
  });
});
