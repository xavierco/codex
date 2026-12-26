import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { useMultiFileAuthState } from "@whiskeysockets/baileys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Deps, resetFailures, runCycle } from "../src/dispatcher.js";
import { createApi } from "../src/server.js";
import { MAX_RECONNECTS, SessionManager, type SocketBundle } from "../src/sessions.js";
import { FakeSender, FakeStore, baseSession } from "./fakes.js";

type Fake = { h: Record<string, (d: any) => void>; ended: boolean; saves: number };
let root: string; let store: FakeStore; let socks: Fake[]; let mgr: SessionManager; let paired: boolean; let logs: string[];

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "wa-aud-")); store = new FakeStore(); socks = []; paired = true; logs = []; resetFailures();
  mgr = new SessionManager({
    store, root, log: (e) => logs.push(e), random: () => 0.5, sleep: async () => {},
    factory: async (_c, dir): Promise<SocketBundle> => {
      const f: Fake = { h: {}, ended: false, saves: 0 }; socks.push(f);
      const sock = { ev: { on: (e: string, cb: (d: any) => void) => { f.h[e] = cb; } }, sendMessage: async () => undefined, logout: async () => { f.h["connection.update"](close(401)); }, end: () => { f.ended = true; } };
      return { sock, paired: () => paired, saveCreds: async () => { f.saves++; writeFileSync(path.join(dir, "creds.json"), "{}"); chmodSync(path.join(dir, "creds.json"), 0o644); } };
    },
  });
  store.sessions.set("A", baseSession("A", { state: "disconnected", enabled: false }));
});
afterEach(async () => { await mgr.shutdown(); vi.useRealTimers(); });
const close = (statusCode: number) => ({ connection: "close", lastDisconnect: { error: { output: { statusCode } } } });
const tick = () => new Promise((r) => setTimeout(r, 10));
const emit = async (u: unknown, i = socks.length - 1) => { socks[i].h["connection.update"](u); await tick(); };
const session = () => store.sessions.get("A")!;

describe("permisos de sessions/<clinic_id>", () => {
  it("corrige a 0700/0600 lo ya existente y lo que se escribe después", async () => {
    chmodSync(root, 0o755);
    mkdirSync(path.join(root, "A"), { mode: 0o755 });
    writeFileSync(path.join(root, "A", "pre-key-1.json"), "{}"); chmodSync(path.join(root, "A", "pre-key-1.json"), 0o644);
    await mgr.start("A");
    expect(statSync(root).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(root, "A")).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(root, "A", "pre-key-1.json")).mode & 0o777).toBe(0o600);
    socks[0].h["creds.update"]({}); await tick();
    expect(statSync(path.join(root, "A", "creds.json")).mode & 0o777).toBe(0o600);
  });
  it("lo que escribe Baileys (credenciales y claves) nace 0600 con umask 077", async () => {
    const previous = process.umask(0o077);
    try {
      const dir = path.join(root, "B"); mkdirSync(dir);
      const { state, saveCreds } = await useMultiFileAuthState(dir);
      await saveCreds(); await saveCreds();
      await state.keys.set({ "pre-key": { "1": { public: new Uint8Array(1), private: new Uint8Array(1) } } });
      expect(readdirSync(dir).length).toBeGreaterThanOrEqual(3);
      for (const f of readdirSync(dir)) expect(statSync(path.join(dir, f)).mode & 0o777).toBe(0o600);
    } finally { process.umask(previous); }
  });
});

describe("reconexión", () => {
  it("sesión vinculada + corte de internet (408) reconecta, no es «QR vencido»", async () => {
    await mgr.start("A"); await emit({ connection: "open" }); await emit(close(408));
    expect(session().last_error).toBe("cierre_408"); expect(logs).toContain("reconnect_scheduled");
  });
  it("QR sin escanear (408) queda como qr_expirado y no insiste", async () => {
    paired = false;
    await mgr.start("A"); await emit({ qr: "q" }); await emit(close(408));
    expect(session()).toMatchObject({ state: "disconnected", last_error: "qr_expirado" });
    expect(logs).not.toContain("reconnect_scheduled");
    await mgr.start("A"); expect(socks).toHaveLength(2);
  });
  it.each([[440, "sesion_reemplazada"], [403, "numero_bloqueado"]])("cierre %i no reintenta", async (code, error) => {
    await mgr.start("A"); await emit({ connection: "open" }); await emit(close(code));
    expect(session()).toMatchObject({ state: "error", last_error: error });
    expect(logs).not.toContain("reconnect_scheduled");
  });
  it("tiene un límite de reintentos", async () => {
    vi.useFakeTimers();
    await mgr.start("A");
    for (let i = 0; i <= MAX_RECONNECTS; i++) {
      socks[socks.length - 1].h["connection.update"](close(500));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    }
    expect(socks).toHaveLength(MAX_RECONNECTS + 1);
    expect(session().last_error).toBe("sin_reconexion");
  });
  it("dos «Conectar» a la vez crean un solo socket; reintentar a mano anula el temporizador", async () => {
    await Promise.all([mgr.start("A"), mgr.start("A")]);
    expect(socks).toHaveLength(1);
    vi.useFakeTimers();
    socks[0].h["connection.update"](close(500)); await vi.advanceTimersByTimeAsync(0);
    await mgr.start("A"); await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(socks).toHaveLength(2);
  });
  it("un socket viejo no escribe credenciales en la sesión nueva; desconectar no deja aviso falso", async () => {
    await mgr.start("A"); await mgr.regenerateQr("A");
    socks[0].h["creds.update"]({}); await tick();
    expect(socks[0].saves).toBe(0);
    await mgr.disconnect("A"); await tick();
    expect(session().last_error).toBeNull(); expect(existsSync(path.join(root, "A"))).toBe(false);
  });
  it("al arrancar solo reanuda sesiones vinculadas", async () => {
    mkdirSync(path.join(root, "A"));
    await mgr.resumeIfPaired("A"); expect(socks).toHaveLength(0);
    writeFileSync(path.join(root, "A", "creds.json"), JSON.stringify({ me: { id: "x" } }));
    await mgr.resumeIfPaired("A"); expect(socks).toHaveLength(1);
  });
});

describe("BAJA entrante", () => {
  const upsert = async (type: string, key: object, message: object) => { socks[0].h["messages.upsert"]({ type, messages: [{ key: { id: "m", fromMe: false, ...key }, message }] }); await tick(); };
  const pn = "584141234567@s.whatsapp.net";
  it.each([
    ["recibida sin conexión (append)", "append", { remoteJid: pn }, { conversation: "BAJA" }],
    ["con LID y número alterno", "notify", { remoteJid: "999@lid", remoteJidAlt: pn }, { conversation: "BAJA" }],
    ["con número principal y LID alterno", "notify", { remoteJid: pn, remoteJidAlt: "999@lid" }, { conversation: "BAJA" }],
    ["en chat con mensajes temporales", "notify", { remoteJid: pn }, { ephemeralMessage: { message: { extendedTextMessage: { text: "baja" } } } }],
  ])("%s", async (_n, type, key, message) => {
    await mgr.start("A"); await upsert(type, key, message);
    expect([...store.optouts]).toEqual(["584141234567"]);
  });
});

describe("despachador y API", () => {
  const NOW = new Date("2026-03-10T15:00:00Z");
  const setup = () => {
    const sender = new FakeSender(); sender.connected.add("A"); store.now = NOW;
    store.sessions.set("A", baseSession("A", { dry_run: false }));
    store.addJob("A", "1"); store.addJob("A", "2", { to_phone: "584140000002" });
    const d: Deps = { store, sender, now: () => NOW, sleep: async () => {}, random: () => 0.5, log: () => {} };
    return { sender, d };
  };
  it.each([["apagar la automatización", { enabled: false }], ["volver a modo prueba", { dry_run: true }]])("%s a mitad del ciclo frena el resto", async (_n, patch) => {
    const { sender, d } = setup();
    d.sleep = async () => { await store.patchSession("A", patch); };
    await runCycle("A", d);
    expect(sender.sent).toHaveLength(1); expect(store.jobs[1].status).toBe("queued");
  });
  it("dos ciclos solapados del mismo consultorio no corren a la vez", async () => {
    const { sender, d } = setup();
    const [, second] = await Promise.all([runCycle("A", d), runCycle("A", d)]);
    expect(second.status).toBe("busy"); expect(sender.sent).toHaveLength(2);
  });
  it("si falla la anotación después de enviar, no se reintenta el envío", async () => {
    const { sender, d } = setup();
    store.markSent = async () => { throw new Error("db"); };
    await runCycle("A", d);
    expect(sender.sent).toHaveLength(1); expect(store.jobs[0].status).toBe("sending");
  });
  it("reactivar tras el freno automático saca la sesión de «en pausa»", async () => {
    store.sessions.set("A", baseSession("A", { state: "paused", enabled: false, last_error: "freno_automatico" }));
    const T = "token-interno-de-prueba-1";
    const server = createApi({ token: T, manager: mgr, store });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const headers = { authorization: `Bearer ${T}` };
    await fetch(`${base}/clinics/A/enabled`, { method: "POST", headers, body: JSON.stringify({ enabled: true }) });
    expect(session()).toMatchObject({ state: "disconnected", enabled: true, last_error: null });
    expect((await fetch(`${base}/clinics/%E0%A4/status`, { headers })).status).toBe(400);
    await new Promise((r) => server.close(r));
  });
});
