import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { createAppointment } from "@/lib/appointments";
import { type User, UserError } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { processEvents } from "@/lib/whatsapp/inbound";
import type { Intent } from "@/lib/whatsapp/parse";
import { markReviewed, reviewList } from "@/lib/whatsapp/review";

const PASSWORD = "clave-de-prueba-1";
let dentist: User;
let otherClinic: User;
let clinicId = "";
let seq = 0;
let day = 0;

const nextDate = () => {
  day++;
  return `2032-${String(1 + Math.floor(day / 28)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`;
};

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Revision", "J-13", { fullName: "Dra Revision", username: "dra-rev", password: PASSWORD });
  dentist = (await userBySession(await login("dra-rev", PASSWORD)))!;
  clinicId = dentist.clinicId;
  // Usuario de otra clínica: solo importa su clinicId para las consultas.
  otherClinic = { ...dentist, id: "usuario-ajeno", clinicId: "clinica-ajena" };
}, 60_000);

afterAll(async () => {
  await closeDb();
});

/** Paciente con teléfono, cita futura y recordatorio enviado. Devuelve el id de la cita y el remitente. */
async function citaConRecordatorio() {
  seq++;
  const local = String(seq).padStart(7, "0");
  const phone = `0414${local}`;
  const from = `58${phone.slice(1)}`;
  const patientId = await createPatient(dentist, {
    full_name: `Paciente Revision ${seq}`,
    id_type: "V",
    id_number: `6${local}`,
    birth_date: "1990-01-01",
    phone,
    whatsapp_opt_in: true,
  });
  const apptId = await createAppointment(dentist, { patientId }, { date: nextDate(), time: "09:00", minutes: 30, reason: "Control" });
  await sql("update appointments set starts_at = now() + interval '2 days', status = 'Pendiente' where id = $1", [apptId]);
  const outId = `wa-rev-out-${local}`;
  await sql(
    "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, sent_at) values ($1,$2,$3,$4,'r24',$5, now() + interval '2 days', 'recordatorio', 'sent', now())",
    [outId, clinicId, apptId, patientId, from],
  );
  return { apptId, from, outId };
}

/** Procesa un botón (o texto sin botón) del paciente y devuelve la fila de wa_inbound creada. */
async function responder(key: string, intent: Intent, from: string, outId?: string) {
  await processEvents([{ type: "message", eventKey: key, from, intent, ...(outId ? { buttonPayload: `o:${outId}:${intent}` } : {}) }]);
  const [row] = await sql<{ id: string }>("select id from wa_inbound where event_key = $1", [key]);
  return row.id;
}

describe("respuestas de WhatsApp por revisar", () => {
  it("un 'no' con botón crea la fila con clinic_id y aparece en la lista de su clínica", async () => {
    const c = await citaConRecordatorio();
    const rowId = await responder("rev-no-1", "no", c.from, c.outId);
    const [row] = await sql<{ clinic_id: string; action: string; needs_review: boolean; appointment_id: string }>(
      "select clinic_id, action, needs_review, appointment_id from wa_inbound where id = $1",
      [rowId],
    );
    expect(row).toMatchObject({ clinic_id: clinicId, action: "no_review", needs_review: true, appointment_id: c.apptId });

    const list = await reviewList(dentist);
    const item = list.find((r) => r.id === rowId);
    expect(item).toBeDefined();
    expect(item!.action).toBe("no_review");
    expect(item!.appointment_id).toBe(c.apptId);
    expect(item!.patient_name).toMatch(/^Paciente Revision/);
    expect(item!.phone).toMatch(/^\+58414/);
    expect(item!.starts_at).toBeInstanceOf(Date);
    // Nunca se guarda ni devuelve texto libre.
    expect(Object.keys(item!)).not.toContain("body");
  });

  it("no aparece para un usuario de otra clínica", async () => {
    const list = await reviewList(otherClinic);
    expect(list).toEqual([]);
  });

  it("un 'reprog' con botón queda como reprog_review sin cambiar la cita", async () => {
    const c = await citaConRecordatorio();
    const rowId = await responder("rev-rp-1", "reprog", c.from, c.outId);
    const [row] = await sql<{ action: string; needs_review: boolean; clinic_id: string }>(
      "select action, needs_review, clinic_id from wa_inbound where id = $1",
      [rowId],
    );
    expect(row).toEqual({ action: "reprog_review", needs_review: true, clinic_id: clinicId });
    const [appt] = await sql<{ status: string }>("select status from appointments where id = $1", [c.apptId]);
    expect(appt.status).toBe("Pendiente");
    expect((await reviewList(dentist)).find((r) => r.id === rowId)?.action).toBe("reprog_review");
  });

  it("una respuesta sin cita asociada no tiene clinic_id y no sale en ninguna lista", async () => {
    seq++;
    const rowId = await responder(`rev-sin-${seq}`, "no", `58414${String(seq).padStart(7, "0")}`);
    const [row] = await sql<{ clinic_id: string | null; action: string }>("select clinic_id, action from wa_inbound where id = $1", [rowId]);
    expect(row).toEqual({ clinic_id: null, action: "unmatched" });
    expect((await reviewList(dentist)).find((r) => r.id === rowId)).toBeUndefined();
  });

  it("markReviewed la saca de la lista", async () => {
    const c = await citaConRecordatorio();
    const rowId = await responder("rev-mark-1", "no", c.from, c.outId);
    expect((await reviewList(dentist)).some((r) => r.id === rowId)).toBe(true);
    await markReviewed(dentist, rowId);
    expect((await reviewList(dentist)).some((r) => r.id === rowId)).toBe(false);
    const [row] = await sql<{ reviewed_at: Date | null }>("select reviewed_at from wa_inbound where id = $1", [rowId]);
    expect(row.reviewed_at).not.toBeNull();
  });

  it("no se puede marcar una fila de otra clínica", async () => {
    const c = await citaConRecordatorio();
    const rowId = await responder("rev-ajena-1", "no", c.from, c.outId);
    await expect(markReviewed(otherClinic, rowId)).rejects.toBeInstanceOf(UserError);
    const [row] = await sql<{ reviewed_at: Date | null }>("select reviewed_at from wa_inbound where id = $1", [rowId]);
    expect(row.reviewed_at).toBeNull();
    expect((await reviewList(dentist)).some((r) => r.id === rowId)).toBe(true);
  });

  it("filas de más de 3 días no salen", async () => {
    const c = await citaConRecordatorio();
    const rowId = await responder("rev-viejo-1", "no", c.from, c.outId);
    await sql("update wa_inbound set received_at = now() - interval '4 days' where id = $1", [rowId]);
    expect((await reviewList(dentist)).some((r) => r.id === rowId)).toBe(false);
    // Dentro de la ventana de 3 días sí sale.
    const recent = await citaConRecordatorio();
    const recentId = await responder("rev-reciente-1", "no", recent.from, recent.outId);
    await sql("update wa_inbound set received_at = now() - interval '2 days' where id = $1", [recentId]);
    expect((await reviewList(dentist)).some((r) => r.id === recentId)).toBe(true);
  });
});
