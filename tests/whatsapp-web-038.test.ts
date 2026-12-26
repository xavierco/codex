import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { type User, UserError } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { puede } from "@/lib/permisos";
import { enqueueDue } from "@/lib/whatsapp/queue";
import { anexarPlantilla, PLANTILLA_FAQ } from "@/lib/whatsapp/plantilla-faq";
import { waAlert, waSetOptions, waWebView } from "@/lib/whatsapp/web";
import { PgStore } from "../wa-worker/src/store";
import { type Deps, runCycle } from "../wa-worker/src/dispatcher";
import { FakeSender } from "../wa-worker/tests/fakes";

let admin: User; let clinic = ""; let store: PgStore;
const HOUR = 3_600_000;

class PollSender extends FakeSender {
  polls = 0;
  async sendPoll(_c: string, phone: string) { return { id: `poll${++this.polls}-${randomUUID()}`, chatJid: `${phone}@s.whatsapp.net` }; }
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE; delete process.env.DATABASE_URL;
  await setupClinic("Consultorio A", "J-1", { fullName: "Dra A", username: "dra-a", password: "clave-de-prueba-1" });
  admin = (await userBySession(await login("dra-a", "clave-de-prueba-1")))!;
  clinic = admin.clinicId;
  // El almacén real del worker sobre la misma base en memoria.
  const query = async (t: string, p: unknown[] = []) => ({ rows: await sql(t, p) });
  store = new PgStore({ query, connect: async () => ({ query, release: () => {} }) } as never);
}, 60_000);
afterAll(async () => { await closeDb(); });
beforeEach(async () => {
  vi.stubEnv("WHATSAPP_ENABLED", "false");
  for (const t of ["wa_polls", "wa_dispatch_log", "wa_outbound", "wa_inbound", "appointments", "patients", "wa_sessions"]) await sql(`delete from ${t}`);
});

describe("opciones y aviso", () => {
  it("guarda use_polls y alert_email, valida y es solo del dueño", async () => {
    expect(puede({ ...admin, role: "asistente" }, "waOptionsAction")).toBe(false);
    await expect(waSetOptions({ ...admin, role: "asistente" }, { usePolls: true, alertEmail: "" })).rejects.toThrow(UserError);
    await expect(waSetOptions(admin, { usePolls: true, alertEmail: "no-es-correo" })).rejects.toThrow(UserError);
    await waSetOptions(admin, { usePolls: false, alertEmail: " Aviso@Ejemplo.com " });
    expect(await waWebView(admin)).toMatchObject({ usePolls: false, alertEmail: "aviso@ejemplo.com", disconnectedAt: null });
    await waSetOptions(admin, { usePolls: true, alertEmail: "" });
    expect(await waWebView(admin)).toMatchObject({ usePolls: true, alertEmail: "" });
  });
  it("avisa solo con la automatización encendida y sin conexión; guarda desde cuándo", async () => {
    await sql("insert into wa_sessions (clinic_id) values ($1)", [clinic]);
    await store.markDisconnected(clinic, "cierre_500");
    expect(await waAlert(admin)).toBeNull();
    await sql("update wa_sessions set enabled=true, state='error' where clinic_id=$1", [clinic]);
    expect(await waAlert(admin)).toEqual({ since: null });
    await store.markDisconnected(clinic, "cierre_500");
    const first = (await waAlert(admin))!.since;
    await store.markDisconnected(clinic, "cierre_503");
    expect((await waAlert(admin))!.since).toBe(first);
    await store.patchSession(clinic, { state: "connected", disconnected_at: null, disconnect_reason: null });
    expect(await waAlert(admin)).toBeNull();
  });
});

describe("plantilla de preguntas frecuentes", () => {
  it("no borra lo escrito y respeta el tope", () => {
    expect(anexarPlantilla("", 8000)).toBe(PLANTILLA_FAQ);
    expect(anexarPlantilla("Mi texto", 8000)).toBe(`Mi texto\n\n${PLANTILLA_FAQ}`);
    expect(anexarPlantilla("x".repeat(7900), 8000)).toBeNull();
  });
});

describe("voto de encuesta sobre la base real", () => {
  async function reminded() {
    const patientId = randomUUID(); const appointmentId = randomUUID();
    const startsAt = new Date(Date.now() + 24 * HOUR);
    await sql("insert into patients (id, clinic_id, full_name, id_number, phone, whatsapp_opt_in, created_by) values ($1,$2,'Ana Prueba','V12345678','04141234567',true,$3)", [patientId, clinic, admin.id]);
    await sql("insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, reason, status, created_by) values ($1,$2,$3,$4,$5,'Control','Pendiente',$6)",
      [appointmentId, clinic, patientId, startsAt.toISOString(), new Date(startsAt.getTime() + HOUR / 2).toISOString(), admin.id]);
    await sql("insert into wa_sessions (clinic_id, enabled, dry_run, state, window_start_hour, window_end_hour) values ($1,true,false,'connected',0,24)", [clinic]);
    await enqueueDue();
    await sql("update wa_outbound set transport='baileys', next_attempt_at=now() - interval '1 minute'");
    const sender = new PollSender(); sender.connected.add(clinic);
    const deps: Deps = { store, sender, now: () => new Date(), sleep: async () => {}, random: () => 0.5, log: () => {} };
    await runCycle(clinic, deps);
    const [row] = await sql<{ wa_message_id: string }>("select wa_message_id from wa_polls");
    const poll = (await store.findPoll(clinic, row.wa_message_id))!;
    const status = async () => (await sql<{ status: string }>("select status from appointments where id=$1", [appointmentId]))[0].status;
    const send = async () => { sender.sent.length = 0; await runCycle(clinic, deps); return sender.sent.map((s) => s.text).join("\n"); };
    return { poll, status, send };
  }

  it("Confirmar cita confirma, envía comprobante y no procesa un segundo voto", async () => {
    const t = await reminded();
    expect(await store.applyPollVote(clinic, t.poll, "Confirmar cita", new Date())).toBe("handled");
    expect(await t.status()).toBe("Confirmada");
    const text = await t.send();
    expect(text).toContain("*confirmada*");
    expect(text).toContain("Ana Prueba");
    expect(text).toContain("Doc.");
    expect(text).not.toContain("12345678");
    expect(await store.applyPollVote(clinic, t.poll, "Cancelar cita", new Date())).toBe("duplicate");
  });
  it("Cancelar cita solo pregunta, ofreciendo reprogramar", async () => {
    const t = await reminded();
    await store.applyPollVote(clinic, t.poll, "Cancelar cita", new Date());
    expect(await t.status()).toBe("Pendiente");
    const text = await t.send();
    expect(text).toContain("desea *cancelar*");
    expect(text).toContain("*reprogramar*");
  });
  it("Reprogramar ofrece horarios sin mover la cita", async () => {
    const t = await reminded();
    await store.applyPollVote(clinic, t.poll, "Reprogramar", new Date());
    expect(await t.status()).toBe("Pendiente");
    expect(await t.send()).toContain("horarios disponibles");
    expect((await sql("select 1 from wa_reschedule_offers where status='open'")).length).toBe(1);
  });
});
