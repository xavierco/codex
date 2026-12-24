import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as any[]);
vi.mock("@/lib/whatsapp/client", () => ({
  sendTemplate: async (p: unknown) => (sent.push(p), { ok: true, wamid: "dryrun-x" }),
}));

import { POST } from "@/app/api/whatsapp/webhook/route";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { createAppointment } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { buildTemplatePayload } from "@/lib/whatsapp/templates";

const SECRET = "secreto-de-prueba";
const password = "clave-de-prueba-1";
let dentist: User;
let clinicId: string;
let seq = 0;

const post = (msg: Record<string, unknown>) => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: [msg] } }] }] });
  const signature = "sha256=" + createHmac("sha256", SECRET).update(body).digest("hex");
  return POST(new Request("http://localhost/api/whatsapp/webhook", { method: "POST", headers: { "x-hub-signature-256": signature }, body }));
};
const button = (id: string, from: string, outId: string, action: string) => ({
  id, from, type: "button", button: { payload: `o:${outId}:${action}`, text: action },
});
const pick = (id: string, from: string, rowId: string) => ({
  id, from, type: "interactive", interactive: { type: "list_reply", list_reply: { id: rowId, title: "x" } },
});
const appt = async (id: string) => (await sql<{ status: string }>("select status from appointments where id=$1", [id]))[0].status;
const moved = (id: string) => sql<{ id: string; starts_at: Date; status: string }>("select id, starts_at, status from appointments where rescheduled_from=$1", [id]);
const inbound = async (key: string) => (await sql<{ action: string }>("select action from wa_inbound where event_key=$1", [key]))[0].action;
const rowsOf = (p: any): { id: string }[] => p.interactive.action.sections[0].rows;

async function fixture(interval = "3 days") {
  seq++;
  const local = String(seq).padStart(7, "0");
  const from = `58414${local}`;
  const patientId = await createPatient(dentist, { full_name: `Paciente ${seq}`, id_type: "V", id_number: `7${local}`, birth_date: "1990-01-01", phone: `0414${local}` });
  const apptId = await createAppointment(dentist, { patientId }, { date: `2029-03-${String(seq).padStart(2, "0")}`, time: "09:00", minutes: 30, reason: "Control" });
  await sql("update appointments set starts_at = now() + $2::interval, ends_at = now() + $2::interval + interval '30 minutes' where id=$1", [apptId, interval]);
  const outId = `wa-out-${local}`;
  await sql(
    "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status) values ($1,$2,$3,$4,'r24',$5,(select starts_at from appointments where id=$3),'t','sent')",
    [outId, clinicId, apptId, patientId, from],
  );
  return { from, apptId, outId };
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.WHATSAPP_TEST_ALLOWLIST;
  process.env.WHATSAPP_APP_SECRET = SECRET;
  process.env.WHATSAPP_ENABLED = "true";
  await setupClinic("Consultorio Botones", "J-9", { fullName: "Dra Botones", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  clinicId = dentist.clinicId;
});
afterAll(async () => {
  delete process.env.WHATSAPP_ENABLED;
  await closeDb();
});
beforeEach(() => {
  sent.length = 0;
});

describe("botones del recordatorio", () => {
  it("cancelar: cancela, audita, avisa una sola vez aunque Meta reintente", async () => {
    const f = await fixture();
    await post(button("b.c1", f.from, f.outId, "cancel"));
    await post(button("b.c1", f.from, f.outId, "cancel"));
    expect(await appt(f.apptId)).toBe("Cancelada");
    expect(await inbound("b.c1")).toBe("cancelled_wa");
    expect(sent).toHaveLength(1);
    const audit = await sql("select 1 from audit_log where entity_id=$1 and detail like 'Cancelada%'", [f.apptId]);
    expect(audit).toHaveLength(1);
  });

  it("«No podré ir»: cancela, ofrece horas y agenda la elegida una sola vez", async () => {
    const f = await fixture();
    await post(button("b.n1", f.from, f.outId, "cancel"));
    const row = rowsOf(sent[0])[0].id;
    await post(pick("b.n2", f.from, row));
    await post(pick("b.n3", f.from, row));
    expect(await appt(f.apptId)).toBe("Cancelada");
    expect(await moved(f.apptId)).toHaveLength(1);
    expect(await inbound("b.n2")).toBe("moved_wa");
    expect(await inbound("b.n3")).toBe("ignored");
    expect(await sql("select 1 from wa_inbound where event_key='b.n1' and reviewed_at is not null")).toHaveLength(1);
  });

  it("sin payload (botones apagados): el texto «No podré ir» queda por revisar y no cancela", async () => {
    const f = await fixture("1 day");
    await post({ id: "b.s1", from: f.from, type: "button", button: { payload: "No podré ir", text: "No podré ir" } });
    expect(await appt(f.apptId)).toBe("Pendiente");
    expect(await inbound("b.s1")).toBe("no_review");
  });

  it("confirmar: confirma y audita", async () => {
    const f = await fixture();
    await post(button("b.ok", f.from, f.outId, "confirm"));
    expect(await appt(f.apptId)).toBe("Confirmada");
    expect(await sql("select 1 from audit_log where entity_id=$1 and detail like 'Confirmada%'", [f.apptId])).toHaveLength(1);
  });

  it("otro teléfono, cita pasada o texto «cancelar»: no cambia nada", async () => {
    const f = await fixture();
    await post(button("b.x1", "584149999999", f.outId, "cancel"));
    await post({ id: "b.x2", from: f.from, type: "text", text: { body: "cancelar" } });
    expect(await appt(f.apptId)).toBe("Pendiente");
    const past = await fixture("-1 hours");
    await post(button("b.x3", past.from, past.outId, "cancel"));
    await post(button("b.x4", past.from, past.outId, "reprog"));
    expect(await appt(past.apptId)).toBe("Pendiente");
    expect(sent).toHaveLength(0);
  });

  it("reprogramar: ofrece horas, no mueve hasta elegir y mueve una sola vez", async () => {
    const f = await fixture();
    await post(button("b.r1", f.from, f.outId, "reprog"));
    expect(await appt(f.apptId)).toBe("Pendiente");
    expect(await moved(f.apptId)).toHaveLength(0);
    const row = rowsOf(sent[0])[0].id;
    await post(pick("b.r2", f.from, row));
    await post(pick("b.r3", f.from, row));
    expect(await appt(f.apptId)).toBe("Reprogramada");
    const next = await moved(f.apptId);
    expect(next).toHaveLength(1);
    expect(new Date(next[0].starts_at).getTime()).toBe(Number(row.split(":")[2]) * 1000);
    expect(await inbound("b.r2")).toBe("moved_wa");
    expect(await inbound("b.r3")).toBe("ignored");
    expect(sent).toHaveLength(2);
  });

  it("hora ya tomada: no hay doble reserva y se ofrecen otras", async () => {
    const a = await fixture();
    const b = await fixture("4 days");
    await post(button("b.t1", a.from, a.outId, "reprog"));
    await post(button("b.t2", b.from, b.outId, "reprog"));
    const slot = rowsOf(sent[0])[0].id.split(":")[2];
    await post(pick("b.t3", a.from, `h:${a.outId}:${slot}`));
    await post(pick("b.t4", b.from, `h:${b.outId}:${slot}`));
    expect(await appt(b.apptId)).toBe("Pendiente");
    expect(await moved(b.apptId)).toHaveLength(0);
    expect(await inbound("b.t4")).toBe("slot_taken");
    expect(rowsOf(sent.at(-1)).map((r) => r.id.split(":")[2])).not.toContain(slot);
  });

  it("interruptor apagado: actualiza la agenda pero no responde", async () => {
    const f = await fixture();
    process.env.WHATSAPP_ENABLED = "false";
    await post(button("b.off", f.from, f.outId, "cancel"));
    process.env.WHATSAPP_ENABLED = "true";
    expect(await appt(f.apptId)).toBe("Cancelada");
    expect(sent).toHaveLength(0);
  });

  it("sin WHATSAPP_TEMPLATE_BUTTONS la plantilla sale sin componentes de botón", () => {
    delete process.env.WHATSAPP_TEMPLATE_BUTTONS;
    const p = buildTemplatePayload("r24", "584140000000", { first: "Ana", clinic: "C", date: "hoy", time: "9:00" }, "wa-out-0000001");
    expect(p.template.components.map((c) => c.type)).toEqual(["body"]);
  });
});
