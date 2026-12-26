/** Fase 5.2: la respuesta a quien escribe sale sin esperar el ciclo de 60 s ni la pausa de recordatorios. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdChat, resetFailures, runCycle, runInteractive, type Deps } from "../src/dispatcher.js";
import { handleInbound } from "../src/inbound.js";
import { SessionManager, type SocketBundle } from "../src/sessions.js";
import type { ClaimFilter } from "../src/store.js";
import { FakeSender, FakeStore, baseSession } from "./fakes.js";

/** FakeStore con los filtros de reclamo del almacén real. */
class Queue extends FakeStore {
  override async claimNext(id: string, _now?: Date, f: ClaimFilter = {}) {
    const reply = (kind: string) => !["r24", "r2", "cancel"].includes(kind);
    const j = this.jobs.find((x) => x.clinic_id === id && x.status === "queued" && x.optIn
      && (!f.phone || x.to_phone === f.phone && reply(x.kind)) && !(f.excludePhones?.includes(x.to_phone) && reply(x.kind)));
    if (!j) return null;
    j.status = "sending"; j.attempts++;
    return j;
  }
}
const ANA = "584140000001", LUIS = "584140000002";
let store: Queue; let sender: FakeSender; let sleep: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>; let deps: Deps;
const composing = { minMs: 800, maxMs: 1600 };
const reply = (id: string, phone = ANA) => store.addJob("c1", id, { kind: "ack_thanks", to_phone: phone });
beforeEach(() => {
  resetFailures();
  store = new Queue(); sender = new FakeSender(); sender.connected.add("c1");
  store.sessions.set("c1", baseSession("c1", { dry_run: false }));
  sleep = vi.fn(async (_ms: number) => {});
  // 23:00 en Caracas: fuera de la ventana de recordatorios.
  deps = { store, sender, now: () => new Date("2027-01-05T03:00:00Z"), sleep, random: () => 0.5, log: () => {} };
});
afterEach(() => { vi.useRealTimers(); });

describe("envío inmediato", () => {
  it("solo la respuesta de ese chat; los recordatorios siguen esperando la ventana", async () => {
    store.addJob("c1", "r", { to_phone: ANA });
    reply("a"); reply("b", LUIS);
    const spy = vi.spyOn(sender, "sendText");
    await runInteractive("c1", ANA, deps, composing);
    expect(sender.sent.map((m) => m.phone)).toEqual([ANA]);
    expect((spy.mock.calls[0] as unknown[])[3]).toEqual({ composingMs: 1200 });
    expect(sleep).not.toHaveBeenCalled();
    expect(store.jobs.find((j) => j.id === "r")!.status).toBe("queued");
    expect((await runCycle("c1", deps)).status).toBe("outside_window");
  });
  it("respeta apagado, modo prueba y topes", async () => {
    reply("a");
    store.sessions.set("c1", baseSession("c1", { enabled: false }));
    expect((await runInteractive("c1", ANA, deps, composing)).status).toBe("disabled");
    store.sessions.set("c1", baseSession("c1", { dry_run: true }));
    expect((await runInteractive("c1", ANA, deps, composing)).simulated).toBe(1);
    expect(sender.sent).toEqual([]);
    reply("b");
    store.sessions.set("c1", baseSession("c1", { dry_run: false, max_per_hour: 0 }));
    expect((await runInteractive("c1", ANA, deps, composing)).status).toBe("cap_reached");
  });
  it("dos disparos a la vez no envían en paralelo ni duplican", async () => {
    reply("a"); reply("b");
    let active = 0, most = 0;
    sender.sendText = async (clinic, phone, text) => {
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--; sender.sent.push({ clinic, phone, text });
      return { id: "x" };
    };
    await Promise.all([runInteractive("c1", ANA, deps, composing), runInteractive("c1", ANA, deps, composing)]);
    expect(sender.sent).toHaveLength(2);
    expect(most).toBe(1);
  });
  it("el ciclo de 60 s no toma la respuesta de un chat que se está atendiendo", async () => {
    deps.now = () => new Date("2027-01-05T15:00:00Z");
    reply("a");
    const release = holdChat("c1", ANA);
    expect((await runCycle("c1", deps)).sent).toBe(0);
    release();
    expect((await runCycle("c1", deps)).sent).toBe(1);
  });
  it("los recordatorios conservan la pausa humana de 8–20 s", async () => {
    deps.now = () => new Date("2027-01-05T15:00:00Z");
    store.addJob("c1", "r1"); store.addJob("c1", "r2", { to_phone: LUIS });
    await runCycle("c1", deps);
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(8000);
    expect(sleep.mock.calls[0][0]).toBeLessThanOrEqual(20000);
  });
  it("inbound dispara al encolar y no en duplicados", async () => {
    const onQueued = vi.fn();
    const msg = { id: "m", phone: ANA, text: "hola" };
    await handleInbound(store, "c1", msg, { onQueued });
    await handleInbound(store, "c1", msg, { onQueued });
    expect(onQueued.mock.calls).toEqual([["c1", ANA]]);
  });
  it("el gestor de sesiones envía al recibir, con «escribiendo…» corto", async () => {
    const handlers: Record<string, (d: any) => void> = {};
    const waits: number[] = [];
    store.said.push({ clinic_id: "c1", phone: ANA, kind: "ack_confirm" });
    const original = store.applyCourtesy.bind(store);
    store.applyCourtesy = async (...args) => { const r = await original(...args); if (r === "replied") reply("a"); return r; };
    const manager: SessionManager = new SessionManager({
      store, root: mkdtempSync(path.join(tmpdir(), "wa-int-")), log: () => {}, sleep: async (ms) => { waits.push(ms); },
      factory: async (): Promise<SocketBundle> => ({
        sock: { ev: { on: (e, cb) => { handlers[e] = cb; } }, sendMessage: async () => ({ key: { id: "x" } }), logout: async () => {}, end: () => {} },
        saveCreds: async () => {}, paired: () => true,
      }),
      replies: { hold: holdChat, dispatch: (c, p) => runInteractive(c, p, { ...deps, sender: manager }, composing) },
    });
    await manager.start("c1");
    handlers["connection.update"]({ connection: "open" });
    await vi.waitFor(() => expect(manager.isConnected("c1")).toBe(true));
    handlers["messages.upsert"]({ type: "notify", messages: [{ key: { id: "IN1", remoteJid: `${ANA}@s.whatsapp.net` }, message: { conversation: "muchas gracias" } }] });
    await vi.waitFor(() => expect(store.jobs[0]?.status).toBe("sent"));
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(800);
    expect(waits[0]).toBeLessThanOrEqual(1600);
    await manager.shutdown();
  });
});
