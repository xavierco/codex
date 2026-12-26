import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { UserError } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { puede } from "@/lib/permisos";
import { claimBatch, enqueueCancel, enqueueDue } from "@/lib/whatsapp/queue";
import { waConnect, waDisconnect, waRegenerateQr, waSetAi, waSetEnabled, waWebView } from "@/lib/whatsapp/web";
import { PgStore } from "../wa-worker/src/store";
import { type Deps, resetFailures, runCycle } from "../wa-worker/src/dispatcher";
import { handleInbound } from "../wa-worker/src/inbound";
import { FakeSender } from "../wa-worker/tests/fakes";

const HOUR = 3_600_000;
let admin: User; let adminB: User; let assistant: User;
let clinicA = ""; let clinicB = "";
let counter = 0;

async function patient(clinic: string, userId: string, o: { optIn?: boolean | null; phone?: string } = {}) {
  const k = ++counter;
  const id = randomUUID();
  const local = String(k).padStart(7, "0");
  await sql(
    "insert into patients (id, clinic_id, full_name, id_number, phone, whatsapp_opt_in, created_by) values ($1,$2,$3,$4,$5,$6,$7)",
    [id, clinic, `Paciente${k} Apellido`, `W${k}-${id.slice(0, 5)}`, o.phone ?? `0414${local}`, o.optIn === undefined ? true : o.optIn, userId],
  );
  return { id, wa: `58${(o.phone ?? `0414${local}`).replace(/^0/, "")}` };
}
async function appt(clinic: string, userId: string, patientId: string, startsAt: Date, status = "Pendiente") {
  const id = randomUUID();
  await sql(
    "insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by) values ($1,$2,$3,$4,$5,'Control',$6,$7)",
    [id, clinic, patientId, startsAt.toISOString(), new Date(startsAt.getTime() + 30 * 60_000).toISOString(), status, userId],
  );
  return id;
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE; delete process.env.DATABASE_URL;
  await setupClinic("Consultorio A", "J-1", { fullName: "Dra A", username: "dra-a", password: "clave-de-prueba-1" });
  admin = (await userBySession(await login("dra-a", "clave-de-prueba-1")))!;
  clinicA = admin.clinicId;
  clinicB = "cli_b_wa";
  await sql("insert into clinics (id, name) values ($1,'Consultorio B')", [clinicB]);
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u_b',$1,'u_b','Dr B','x','admin')", [clinicB]);
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u_as',$1,'u_as','Asist','x','asistente')", [clinicA]);
  adminB = { ...admin, id: "u_b", clinicId: clinicB, clinicName: "Consultorio B", role: "admin" };
  assistant = { ...admin, id: "u_as", role: "asistente" };
}, 60_000);
afterAll(async () => { await closeDb(); });
beforeEach(async () => {
  vi.stubEnv("WHATSAPP_ENABLED", "false");
  delete process.env.WHATSAPP_TEST_ALLOWLIST;
  for (const t of ["wa_dispatch_log", "wa_outbound", "wa_inbound", "wa_optout", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
  resetFailures();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("migración 028", () => {
  it("queda registrada y crea wa_sessions con valores seguros por defecto", async () => {
    expect((await sql<{ name: string }>("select name from schema_migrations")).map((r) => r.name)).toContain("028_whatsapp_web.sql");
    await sql("insert into wa_sessions (clinic_id) values ($1)", [clinicA]);
    const [r] = await sql<Record<string, unknown>>("select * from wa_sessions where clinic_id=$1", [clinicA]);
    expect(r).toMatchObject({ state: "disconnected", enabled: false, dry_run: true, max_per_hour: 25, max_per_day: 120, window_start_hour: 8, window_end_hour: 20, phone: null, last_connected_at: null, last_error: null });
  });
  it("valida estados, topes, ventana, teléfono y error no sensible", async () => {
    await sql("insert into wa_sessions (clinic_id) values ($1)", [clinicA]);
    const bad = (set: string) => expect(sql(`update wa_sessions set ${set} where clinic_id=$1`, [clinicA])).rejects.toThrow();
    await bad("state='otro'"); await bad("max_per_hour=0"); await bad("max_per_day=5000"); await bad("window_start_hour=20, window_end_hour=8");
    await bad("window_end_hour=25"); await bad("phone='+58 414'"); await bad("last_error='Error: token=ABC123 y más'");
    for (const s of ["disconnected", "qr", "connected", "paused", "error"]) await sql("update wa_sessions set state=$2 where clinic_id=$1", [clinicA, s]);
    await sql("update wa_sessions set last_error='cierre_500', phone='584141234567' where clinic_id=$1", [clinicA]);
  });
  it("es una sesión por consultorio y se borra con el consultorio", async () => {
    await sql("insert into wa_sessions (clinic_id) values ($1)", [clinicA]);
    await expect(sql("insert into wa_sessions (clinic_id) values ($1)", [clinicA])).rejects.toThrow();
    await expect(sql("insert into wa_sessions (clinic_id) values ('no_existe')")).rejects.toThrow();
  });
  it("wa_outbound: transport es 'cloud' por defecto y solo admite cloud|baileys", async () => {
    const p = await patient(clinicA, admin.id);
    const a = await appt(clinicA, admin.id, p.id, new Date(Date.now() + 24 * HOUR));
    const ins = (id: string, t?: string) => sql(`insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template${t ? ", transport" : ""}) values ($1,$2,$3,$4,'r24',$5,now(),'x'${t ? ",$6" : ""})`, t ? [id, clinicA, a, p.id, p.wa, t] : [id, clinicA, a, p.id, p.wa]);
    await ins(randomUUID());
    expect((await sql<{ transport: string }>("select transport from wa_outbound"))[0].transport).toBe("cloud");
    await expect(ins(randomUUID(), "telegram")).rejects.toThrow();
  });
  it("wa_dispatch_log solo admite modos y resultados conocidos", async () => {
    await expect(sql("insert into wa_dispatch_log (id, clinic_id, mode, outcome) values ('x',$1,'raro','sent')", [clinicA])).rejects.toThrow();
    await sql("insert into wa_dispatch_log (id, clinic_id, mode, outcome) values ('y',$1,'dry_run','simulated')", [clinicA]);
  });
});

describe("compatibilidad con Meta/Cloud API", () => {
  it("claimBatch (Cloud) no reclama filas 'baileys' y sí las 'cloud'", async () => {
    const p = await patient(clinicA, admin.id);
    const a = await appt(clinicA, admin.id, p.id, new Date(Date.now() + 24 * HOUR));
    for (const [i, t] of ["cloud", "baileys"].entries()) {
      await sql("insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport) values ($1,$2,$3,$4,$5,$6,now(),'x',$7)", [randomUUID(), clinicA, a, p.id, i ? "r2" : "r24", p.wa, t]);
    }
    const got = await claimBatch(10);
    expect(got).toHaveLength(1); expect((got[0] as unknown as { transport: string }).transport).toBe("cloud");
    expect((await sql<{ status: string }>("select status from wa_outbound where transport='baileys'"))[0].status).toBe("queued");
  });
  it("con Cloud apagado y sin sesiones habilitadas no se encola nada (igual que antes)", async () => {
    const p = await patient(clinicA, admin.id);
    await appt(clinicA, admin.id, p.id, new Date(Date.now() + 24 * HOUR));
    expect(await enqueueDue(new Date())).toEqual({ r24: 0, r2: 0 });
  });
  it("con Cloud apagado, solo los consultorios con puente habilitado encolan, con transport 'baileys'", async () => {
    await sql("insert into wa_sessions (clinic_id, enabled) values ($1, true)", [clinicA]);
    await sql("insert into wa_sessions (clinic_id, enabled) values ($1, false)", [clinicB]);
    const pa = await patient(clinicA, admin.id); const pb = await patient(clinicB, "u_b");
    await appt(clinicA, admin.id, pa.id, new Date(Date.now() + 24 * HOUR)); await appt(clinicB, "u_b", pb.id, new Date(Date.now() + 24 * HOUR));
    expect(await enqueueDue(new Date())).toEqual({ r24: 1, r2: 0 });
    const rows = await sql<{ clinic_id: string; transport: string }>("select clinic_id, transport from wa_outbound");
    expect(rows).toEqual([{ clinic_id: clinicA, transport: "baileys" }]);
  });
  it("con Cloud encendido, el consultorio sin puente sigue en 'cloud'", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "true");
    await sql("insert into wa_sessions (clinic_id, enabled) values ($1, true)", [clinicA]);
    const pa = await patient(clinicA, admin.id); const pb = await patient(clinicB, "u_b");
    await appt(clinicA, admin.id, pa.id, new Date(Date.now() + 24 * HOUR)); await appt(clinicB, "u_b", pb.id, new Date(Date.now() + 24 * HOUR));
    await enqueueDue(new Date());
    const rows = await sql<{ clinic_id: string; transport: string }>("select clinic_id, transport from wa_outbound order by clinic_id");
    expect(Object.fromEntries(rows.map((r) => [r.clinic_id, r.transport]))).toEqual({ [clinicA]: "baileys", [clinicB]: "cloud" });
  });
});

/** Despachador del worker contra el SQL real (PGlite): aislamiento, consentimiento, BAJA y topes. */
describe("worker + base real: despachador por clinic_id", () => {
  const mk = async (): Promise<{ store: PgStore; deps: Deps; sender: FakeSender }> => {
    const store = new PgStore({ query: async (t: string, p: unknown[]) => ({ rows: await sql(t, p) }) } as never);
    const sender = new FakeSender(); sender.connected.add(clinicA); sender.connected.add(clinicB);
    // Reloj real (la bitácora usa now() de la base); la ventana horaria se prueba aparte, con sesiones de 0 a 24 h aquí.
    return { store, sender, deps: { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} } };
  };
  const session = async (c: string, extra = "") => {
    await sql("insert into wa_sessions (clinic_id, state, enabled, window_start_hour, window_end_hour) values ($1,'connected',true,0,24)", [c]);
    if (extra) await sql(`update wa_sessions set ${extra} where clinic_id=$1`, [c]);
  };
  const queue = async (clinic: string, uid: string, o: { optIn?: boolean; status?: string; hours?: number; phone?: string } = {}) => {
    const p = await patient(clinic, uid, { optIn: o.optIn ?? true, phone: o.phone });
    const a = await appt(clinic, uid, p.id, new Date(Date.now() + (o.hours ?? 24) * HOUR), o.status ?? "Pendiente");
    const id = randomUUID();
    await sql("insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport) values ($1,$2,$3,$4,'r24',$5,now(),'x','baileys')", [id, clinic, a, p.id, p.wa]);
    return { id, wa: p.wa };
  };

  it("dry-run (por defecto): simula, registra en la bitácora y no transmite", async () => {
    const { deps, sender } = await mk();
    await session(clinicA); await queue(clinicA, admin.id); await queue(clinicA, admin.id);
    const r = await runCycle(clinicA, deps);
    expect(r.simulated).toBe(2); expect(sender.sent).toHaveLength(0);
    expect(await sql("select mode, outcome from wa_dispatch_log")).toEqual([{ mode: "dry_run", outcome: "simulated" }, { mode: "dry_run", outcome: "simulated" }]);
    const log = JSON.stringify(await sql("select * from wa_dispatch_log"));
    expect(log).not.toMatch(/5841/); // la bitácora no guarda teléfonos
  });
  it("aislamiento: A solo despacha lo de A; B queda intacto", async () => {
    const { deps, sender } = await mk();
    await session(clinicA, "dry_run=false"); await session(clinicB, "dry_run=false");
    const a = await queue(clinicA, admin.id); const b = await queue(clinicB, "u_b");
    await runCycle(clinicA, deps);
    expect(sender.sent.map((s) => s.phone)).toEqual([a.wa]);
    expect((await sql<{ status: string }>("select status from wa_outbound where id=$1", [b.id]))[0].status).toBe("queued");
    expect(sender.sent[0].text).toContain("Consultorio A");
  });
  it("respeta consentimiento, BAJA (wa_optout), citas canceladas y citas por empezar", async () => {
    const { deps, sender } = await mk();
    await session(clinicA, "dry_run=false");
    await queue(clinicA, admin.id, { optIn: false }); await queue(clinicA, admin.id, { status: "Cancelada" }); await queue(clinicA, admin.id, { hours: 0.1 });
    const baja = await queue(clinicA, admin.id); await sql("insert into wa_optout (phone, source) values ($1,'test')", [baja.wa]);
    const ok = await queue(clinicA, admin.id);
    await runCycle(clinicA, deps);
    expect(sender.sent.map((s) => s.phone)).toEqual([ok.wa]);
  });
  it("tope por hora desde la bitácora real", async () => {
    const { deps, sender } = await mk();
    await session(clinicA, "max_per_hour=2"); await sql("update wa_sessions set dry_run=false where clinic_id=$1", [clinicA]);
    for (let i = 0; i < 5; i++) await queue(clinicA, admin.id);
    const r = await runCycle(clinicA, deps);
    expect(r.sent).toBe(2); expect(sender.sent).toHaveLength(2);
  });
  it("BAJA entrante: opt-out, consentimiento retirado solo en ese consultorio y cola frenada", async () => {
    const { store } = await mk();
    const a = await queue(clinicA, admin.id, { phone: "04141110000" }); const b = await queue(clinicB, "u_b", { phone: "04141110000" });
    await handleInbound(store, clinicA, { id: "w1", phone: a.wa, text: " Baja " });
    expect((await sql("select 1 from wa_optout where phone=$1", [a.wa])).length).toBe(1);
    expect((await sql<{ whatsapp_opt_in: boolean }>("select whatsapp_opt_in from patients where clinic_id=$1", [clinicA]))[0].whatsapp_opt_in).toBe(false);
    expect((await sql<{ whatsapp_opt_in: boolean }>("select whatsapp_opt_in from patients where clinic_id=$1", [clinicB]))[0].whatsapp_opt_in).toBe(true);
    expect((await sql<{ status: string }>("select status from wa_outbound where id=$1", [a.id]))[0].status).toBe("skipped");
    expect((await sql<{ intent: string; clinic_id: string }>("select intent, clinic_id from wa_inbound"))[0]).toEqual({ intent: "optout", clinic_id: clinicA });
    expect(b.id).toBeTruthy();
  });
});

describe("pantalla «Conectar WhatsApp»: aislamiento y roles", () => {
  const fetchMock = () => { const f = vi.fn(async (url: string, _init?: RequestInit) => Response.json(url.endsWith("/qr") ? { qr: "data:image/png;base64,AAA", state: "qr" } : { state: "qr" })); vi.stubGlobal("fetch", f); return f; };

  it("el asistente (no admin) es rechazado en lectura y en cada acción", async () => {
    vi.stubEnv("WA_WORKER_TOKEN", "token-del-servidor-1234");
    const f = fetchMock();
    await expect(waWebView(assistant)).rejects.toThrow(UserError);
    for (const fn of [waConnect, waDisconnect, waRegenerateQr]) await expect(fn(assistant)).rejects.toThrow(UserError);
    await expect(waSetEnabled(assistant, true)).rejects.toThrow(UserError);
    expect(f).not.toHaveBeenCalled();
    expect(puede(assistant, "waToggleAction")).toBe(false); expect(puede(admin, "waToggleAction")).toBe(true);
  });
  it("cada admin ve solo su sesión y el worker se llama con SU clinic_id y el token del servidor", async () => {
    vi.stubEnv("WA_WORKER_TOKEN", "token-del-servidor-1234");
    await sql("insert into wa_sessions (clinic_id, state, phone, enabled) values ($1,'connected','584140000001',true), ($2,'qr',null,false)", [clinicA, clinicB]);
    const f = fetchMock();
    const va = await waWebView(admin); const vb = await waWebView(adminB);
    expect(va).toMatchObject({ state: "connected", phone: "584140000001", enabled: true, dryRun: true, workerUp: true });
    expect(vb).toMatchObject({ state: "qr", phone: null, enabled: false, qr: "data:image/png;base64,AAA" });
    const urls = f.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u.includes(clinicB)).length).toBe(2); expect(urls.filter((u) => u.includes(clinicA)).length).toBe(1);
    for (const c of f.mock.calls) expect((c[1] as RequestInit).headers).toMatchObject({ authorization: "Bearer token-del-servidor-1234" });
    expect(JSON.stringify(va)).not.toContain("token-del-servidor");
    await waConnect(adminB); await waSetEnabled(adminB, true);
    const last = f.mock.calls.slice(-2).map((c) => String(c[0]));
    expect(last.every((u) => u.includes(`/clinics/${clinicB}/`))).toBe(true);
  });
  it("worker caído o sin token: la vista no se rompe y las acciones dan un aviso claro", async () => {
    vi.stubEnv("WA_WORKER_TOKEN", "token-del-servidor-1234");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    const v = await waWebView(admin);
    expect(v).toMatchObject({ workerUp: false, state: "disconnected", dryRun: true, enabled: false });
    await expect(waConnect(admin)).rejects.toThrow(/no está disponible/);
    vi.stubEnv("WA_WORKER_TOKEN", "");
    const f = fetchMock();
    expect((await waWebView(admin)).workerUp).toBe(false); expect(f).not.toHaveBeenCalled();
  });
  it("409 del worker se traduce a un aviso en español", async () => {
    vi.stubEnv("WA_WORKER_TOKEN", "token-del-servidor-1234");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 409 })));
    await expect(waRegenerateQr(admin)).rejects.toThrow(/ya está conectado/);
  });
});

describe("auditoría: aviso de cancelación, carreras y privacidad", () => {
  const store = () => new PgStore({ query: async (t: string, p: unknown[]) => ({ rows: await sql(t, p) }) } as never);
  const deps = (sender: FakeSender): Deps => ({ store: store(), sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} });
  const bridge = (c: string, dry: boolean, enabled = true) =>
    sql("insert into wa_sessions (clinic_id, state, enabled, dry_run, window_start_hour, window_end_hour) values ($1,'connected',$2,$3,0,24)", [c, enabled, dry]);
  async function reminder(o: { status?: string; transport?: string; errorCode?: string | null; rowStatus?: string; apptStatus?: string; age?: string } = {}) {
    const p = await patient(clinicA, admin.id);
    const a = await appt(clinicA, admin.id, p.id, new Date(Date.now() + 24 * HOUR), o.apptStatus ?? "Pendiente");
    const id = randomUUID();
    await sql(
      `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, transport, status, error_code, sent_at, next_attempt_at)
       values ($1,$2,$3,$4,'r24',$5,now(),'x',$6,$7,$8,case when $7='sent' then now() end, now() - $9::interval)`,
      [id, clinicA, a, p.id, p.wa, o.transport ?? "baileys", o.rowStatus ?? "sent", o.errorCode ?? null, o.age ?? "0 minutes"],
    );
    return { id, a, wa: p.wa };
  }
  const rows = () => sql<{ kind: string; status: string; transport: string; error_code: string | null }>("select kind, status, transport, error_code from wa_outbound order by kind");
  const cancel = (a: string) => sql("update appointments set status='Cancelada' where id=$1", [a]);

  it("cancelación con puente y Meta apagado: se encola 'baileys' y el worker la envía", async () => {
    await bridge(clinicA, false);
    const r = await reminder(); await cancel(r.a);
    expect(await enqueueCancel(r.a)).toBe(1);
    expect((await rows()).find((x) => x.kind === "cancel")).toMatchObject({ status: "queued", transport: "baileys" });
    const sender = new FakeSender(); sender.connected.add(clinicA);
    expect((await runCycle(clinicA, deps(sender))).sent).toBe(1);
    expect(sender.sent[0].text).toContain("cancelada");
    expect(await enqueueCancel(r.a)).toBe(0); // no se repite
  });
  it("en modo prueba el recordatorio simulado permite simular el aviso; en vivo no", async () => {
    await bridge(clinicA, true);
    const r = await reminder({ rowStatus: "skipped", errorCode: "dry_run" }); await cancel(r.a);
    expect(await enqueueCancel(r.a)).toBe(1);
    await sql("delete from wa_outbound where kind='cancel'");
    await sql("update wa_sessions set dry_run=false");
    expect(await enqueueCancel(r.a)).toBe(0);
  });
  it("reprogramar solo frena lo pendiente; sin puente y sin Meta no se toca nada", async () => {
    const r = await reminder({ rowStatus: "queued", transport: "cloud" });
    expect(await enqueueCancel(r.a)).toBe(0);
    expect((await rows())[0].status).toBe("queued");
    await sql("update wa_outbound set transport='baileys'");
    await bridge(clinicA, false);
    expect(await enqueueCancel(r.a, { reschedule: true })).toBe(0);
    expect(await rows()).toEqual([{ kind: "r24", status: "skipped", transport: "baileys", error_code: null }]);
  });
  it("sin puente, con Meta encendido, el aviso sigue siendo 'cloud'", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "true");
    const r = await reminder({ transport: "cloud" }); await cancel(r.a);
    expect(await enqueueCancel(r.a)).toBe(1);
    expect((await rows()).find((x) => x.kind === "cancel")!.transport).toBe("cloud");
  });
  it("lo atascado en 'sending' no se reenvía (ni el tick de Meta lo devuelve a la cola)", async () => {
    await bridge(clinicA, false);
    await reminder({ rowStatus: "sending", age: "30 minutes" });
    await claimBatch(10);
    expect((await rows())[0].status).toBe("sending");
    const sender = new FakeSender(); sender.connected.add(clinicA);
    await runCycle(clinicA, deps(sender));
    expect(sender.sent).toHaveLength(0);
    expect((await rows())[0]).toMatchObject({ status: "failed", error_code: "envio_incierto" });
  });
  it("cada intento fallido cuenta para los topes y no guarda el texto del error", async () => {
    await bridge(clinicA, false);
    await reminder({ rowStatus: "queued" });
    const sender = new FakeSender(); sender.connected.add(clinicA); sender.failWith = "584141234567";
    await runCycle(clinicA, deps(sender));
    expect(await sql("select outcome from wa_dispatch_log")).toEqual([{ outcome: "failed" }]);
    expect((await rows())[0]).toMatchObject({ status: "queued", error_code: "send_error" });
  });
  it("del chat solo se anota la respuesta a un recordatorio enviado, ligada a su cita", async () => {
    const s = store();
    await handleInbound(s, clinicA, { id: "x1", phone: "584149999999", text: "hola, ¿cómo estás?" });
    expect(await sql("select 1 from wa_inbound")).toHaveLength(0);
    const r = await reminder();
    await handleInbound(s, clinicB, { id: "x2", phone: r.wa, text: "no" });
    expect(await sql("select 1 from wa_inbound")).toHaveLength(0); // otro consultorio
    await handleInbound(s, clinicA, { id: "x3", phone: r.wa, text: "no" });
    expect(await sql("select clinic_id, appointment_id, action, needs_review from wa_inbound")).toEqual([{ clinic_id: clinicA, appointment_id: r.a, action: "no_review", needs_review: true }]);
  });
  it("apagar la automatización funciona con el worker caído, solo en SU consultorio", async () => {
    await bridge(clinicA, true); await bridge(clinicB, true);
    vi.stubEnv("WA_WORKER_TOKEN", "token-del-servidor-1234");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    await waSetEnabled(admin, false);
    expect(await sql("select clinic_id, enabled from wa_sessions order by enabled")).toEqual([{ clinic_id: clinicA, enabled: false }, { clinic_id: clinicB, enabled: true }]);
    await expect(waSetEnabled(admin, true)).rejects.toThrow(/no está disponible/);
  });
  it("un token corto no sale del servidor", async () => {
    vi.stubEnv("WA_WORKER_TOKEN", "corto");
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    await waWebView(admin);
    expect(f).not.toHaveBeenCalled();
  });
  it("solo un worker toma el candado de la base", async () => {
    let taken = false; let released = 0;
    const pool = { connect: async () => ({ query: async (t: string) => { const r = await sql<{ ok: boolean }>(t); const ok = r[0].ok && !taken; if (ok) taken = true; return { rows: [{ ok }] }; }, on: () => {}, release: () => { released++; } }), end: async () => {} };
    const first = new PgStore(pool as never); const second = new PgStore(pool as never);
    expect(await first.lockSingleInstance(() => {})).toBe(true);
    expect(await second.lockSingleInstance(() => {})).toBe(false);
    await first.close();
    expect(released).toBe(2);
  });
});

describe("asistente IA (Fase 5.2)", () => {
  it("lo guarda el dueño, solo en su consultorio, y valida el límite", async () => {
    await waSetAi(admin, { enabled: true, knowledge: " Consulta: $30 ", dailyLimit: "" });
    expect(await waWebView(admin)).toMatchObject({ aiEnabled: true, aiKnowledge: "Consulta: $30", aiDailyLimit: 300, aiTurnsToday: 0, aiKeyConfigured: null, enabled: false, dryRun: true });
    expect((await waWebView(adminB)).aiEnabled).toBe(false);
    await expect(waSetAi(admin, { enabled: true, knowledge: "", dailyLimit: "-1" })).rejects.toThrow(UserError);
    await expect(waSetAi(assistant, { enabled: true, knowledge: "", dailyLimit: "1" })).rejects.toThrow(UserError);
    expect(puede(assistant, "waAiAction")).toBe(false);
  });
});
