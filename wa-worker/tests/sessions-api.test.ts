import { existsSync, mkdtempSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleInbound } from "../src/inbound.js";
import { createApi } from "../src/server.js";
import { SessionManager, type SocketBundle, backoffMs } from "../src/sessions.js";
import { FakeStore, baseSession } from "./fakes.js";

/** Socket simulado: nunca toca la red ni WhatsApp. */
function fakeSock() {
  const h: Record<string, (d: any) => void> = {};
  const sock = {
    ev: { on: (e: string, cb: (d: any) => void) => { h[e] = cb; } },
    sendMessage: async () => ({ key: { id: "x" } }), logout: async () => {}, end: () => {}, user: { id: "584141112233:5@s.whatsapp.net" },
  };
  return { sock, h };
}

let root: string; let store: FakeStore; let socks: Record<string, ReturnType<typeof fakeSock>>; let mgr: SessionManager;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "wa-sessions-")); store = new FakeStore(); socks = {};
  mgr = new SessionManager({
    store, root, log: () => {}, random: () => 0.5, sleep: async () => {},
    factory: async (clinicId): Promise<SocketBundle> => { const f = fakeSock(); socks[clinicId] = f; return { sock: f.sock as never, saveCreds: async () => {}, paired: () => true }; },
  });
  for (const c of ["A", "B"]) store.sessions.set(c, baseSession(c, { state: "disconnected", enabled: false }));
});
afterEach(async () => { await mgr.shutdown(); });
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("sesiones multi-consultorio", () => {
  it("cada consultorio tiene su carpeta sessions/<clinic_id> (modo 700) y su socket", async () => {
    await mgr.start("A"); await mgr.start("B");
    expect(mgr.activeClinics().sort()).toEqual(["A", "B"]);
    for (const c of ["A", "B"]) { const d = path.join(root, c); expect(existsSync(d)).toBe(true); expect(statSync(d).mode & 0o777).toBe(0o700); }
    expect(socks.A.sock).not.toBe(socks.B.sock);
  });
  it("rechaza clinic_id con path traversal", async () => {
    await expect(mgr.start("../evil")).rejects.toThrow();
    await expect(mgr.disconnect("a/b")).rejects.toThrow();
    expect(existsSync(path.join(root, "..", "evil"))).toBe(false);
  });
  it("el QR y el estado son de cada consultorio", async () => {
    await mgr.start("A"); await mgr.start("B");
    socks.A.h["connection.update"]({ qr: "QR-DE-A" }); await tick();
    expect(store.sessions.get("A")!.state).toBe("qr"); expect(store.sessions.get("B")!.state).toBe("disconnected");
    expect(await mgr.qrDataUrl("A")).toMatch(/^data:image\/png;base64,/); expect(await mgr.qrDataUrl("B")).toBeNull();
  });
  it("conectar guarda teléfono y hora solo de ese consultorio", async () => {
    await mgr.start("A"); await mgr.start("B");
    socks.A.h["connection.update"]({ connection: "open" }); await tick();
    const a = store.sessions.get("A")!;
    expect(a.state).toBe("connected"); expect(a.phone).toBe("584141112233"); expect(a.last_connected_at).toBeInstanceOf(Date);
    expect(store.sessions.get("B")!.phone).toBeNull(); expect(mgr.isConnected("B")).toBe(false);
  });
  it("si A se desconecta (loggedOut), B sigue conectado y A borra solo sus credenciales", async () => {
    await mgr.start("A"); await mgr.start("B");
    socks.A.h["connection.update"]({ connection: "open" }); socks.B.h["connection.update"]({ connection: "open" }); await tick();
    socks.A.h["connection.update"]({ connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } }); await tick();
    expect(store.sessions.get("A")!.state).toBe("disconnected"); expect(existsSync(path.join(root, "A"))).toBe(false);
    expect(mgr.isConnected("B")).toBe(true); expect(store.sessions.get("B")!.state).toBe("connected"); expect(existsSync(path.join(root, "B"))).toBe(true);
  });
  it("una caída que no es logout deja error en ese consultorio y reconecta con backoff", async () => {
    await mgr.start("A"); await mgr.start("B");
    socks.A.h["connection.update"]({ connection: "open" }); socks.B.h["connection.update"]({ connection: "open" }); await tick();
    socks.A.h["connection.update"]({ connection: "close", lastDisconnect: { error: { output: { statusCode: 500 } } } }); await tick();
    expect(store.sessions.get("A")!.state).toBe("error"); expect(store.sessions.get("A")!.last_error).toBe("cierre_500");
    expect(store.sessions.get("B")!.state).toBe("connected");
  });
  it("backoff creciente y acotado", () => {
    expect(backoffMs(0, () => 0.5)).toBe(2000); expect(backoffMs(3, () => 0.5)).toBe(16000); expect(backoffMs(20, () => 0.5)).toBe(300000);
  });
  it("desconectar es por consultorio", async () => {
    await mgr.start("A"); await mgr.start("B");
    socks.A.h["connection.update"]({ connection: "open" }); socks.B.h["connection.update"]({ connection: "open" }); await tick();
    await mgr.disconnect("A");
    expect(store.sessions.get("A")!.state).toBe("disconnected"); expect(mgr.isConnected("B")).toBe(true);
  });
  it("no se puede regenerar QR con sesión conectada", async () => {
    await mgr.start("A"); socks.A.h["connection.update"]({ connection: "open" }); await tick();
    expect(await mgr.regenerateQr("A")).toBe(false);
  });
});

describe("entrantes", () => {
  it("BAJA registra opt-out y deja de enviar a ese número; el texto no se guarda", async () => {
    store.addJob("A", "j1", { to_phone: "584140000001" });
    const r = await handleInbound(store, "A", { id: "m1", phone: "584140000001", text: "  BAJA " });
    expect(r).toMatchObject({ intent: "optout", optedOut: true });
    expect(store.optouts.has("584140000001")).toBe(true); expect(store.jobs[0].optIn).toBe(false);
  });
  it("es idempotente por (clinic_id, id)", async () => {
    await handleInbound(store, "A", { id: "m1", phone: "584140000001", text: "si" });
    expect((await handleInbound(store, "A", { id: "m1", phone: "584140000001", text: "si" })).duplicate).toBe(true);
    expect((await handleInbound(store, "B", { id: "m1", phone: "584140000001", text: "si" })).duplicate).toBe(false);
  });
  it("mensajes de grupos o de otros países se ignoran", async () => {
    await mgr.start("A"); socks.A.h["connection.update"]({ connection: "open" }); await tick();
    const msg = (jid: string, id = "g1") => ({ type: "notify", messages: [{ key: { id, remoteJid: jid, fromMe: false }, message: { conversation: "baja" } }] });
    socks.A.h["messages.upsert"](msg("120363@g.us", "g0")); socks.A.h["messages.upsert"](msg("346001234567@s.whatsapp.net", "g0b")); await tick();
    expect(store.inbound.size).toBe(0);
    socks.A.h["messages.upsert"](msg("584141234567@s.whatsapp.net", "g1")); await tick();
    socks.A.h["messages.upsert"](msg("573001234567@s.whatsapp.net", "g2")); await tick();
    expect(store.inbound.size).toBe(2);
  });
});

describe("API interna", () => {
  let server: ReturnType<typeof createApi>; let base: string;
  const TOKEN = "token-interno-de-prueba-1";
  const start = async (token: string | undefined) => {
    server = createApi({ token, manager: mgr, store });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  afterEach(() => new Promise((r) => server.close(() => r(null))));
  const call = (p: string, init: RequestInit = {}, auth: string | null = `Bearer ${TOKEN}`) =>
    fetch(base + p, { ...init, headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" } });

  it("sin token configurado rechaza TODO (aunque se mande cabecera)", async () => {
    await start(undefined);
    for (const auth of [null, "Bearer ", "Bearer undefined", "Bearer "]) expect((await call("/clinics/A/status", {}, auth)).status).toBe(401);
    expect((await call("/clinics/A/connect", { method: "POST" }, null)).status).toBe(401);
  });
  it("con token configurado, sin cabecera o con token errado → 401, y no cambia nada", async () => {
    await start(TOKEN);
    expect((await call("/clinics/A/status", {}, null)).status).toBe(401);
    expect((await call("/clinics/A/status", {}, "Bearer otro-token-distinto-1")).status).toBe(401);
    expect((await call("/clinics/A/enabled", { method: "POST", body: JSON.stringify({ enabled: true }) }, null)).status).toBe(401);
    expect(store.sessions.get("A")!.enabled).toBe(false);
    expect(mgr.activeClinics()).toEqual([]);
  });
  it("401 también para rutas inexistentes (no revela nada sin token)", async () => {
    await start(TOKEN);
    expect((await call("/lo/que/sea", {}, null)).status).toBe(401);
    expect((await call("/lo/que/sea")).status).toBe(404);
  });
  it("estado, conectar, QR, enabled y desconectar por clinic_id", async () => {
    await start(TOKEN);
    expect(await (await call("/clinics/A/status")).json()).toMatchObject({ state: "disconnected", dry_run: true });
    expect((await call("/clinics/A/connect", { method: "POST" })).status).toBe(200);
    socks.A.h["connection.update"]({ qr: "QR-A" }); await tick();
    const qr = await (await call("/clinics/A/qr")).json();
    expect(qr.qr).toMatch(/^data:image\/png/); expect(qr.state).toBe("qr");
    expect(JSON.stringify(await (await call("/clinics/A/status")).json())).not.toContain("QR-A");
    expect((await (await call("/clinics/A/enabled", { method: "POST", body: JSON.stringify({ enabled: true }) })).json()).enabled).toBe(true);
    expect(store.sessions.get("B")!.enabled).toBe(false);
    expect((await call("/clinics/A/disconnect", { method: "POST" })).status).toBe(200);
    expect((await (await call("/clinics/A/qr")).json()).qr).toBeNull();
  });
  it("valida clinic_id y cuerpo; método incorrecto", async () => {
    await start(TOKEN);
    expect((await call("/clinics/..%2Fx/status")).status).toBe(400);
    expect((await call("/clinics/A/enabled", { method: "POST", body: JSON.stringify({ enabled: "si" }) })).status).toBe(400);
    expect((await call("/clinics/A/status", { method: "POST" })).status).toBe(405);
  });
  it("por defecto el worker escucha en 127.0.0.1", async () => {
    await start(TOKEN);
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
  });
});
