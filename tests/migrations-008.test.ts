import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { appointmentsOn, createAppointment } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";

const password = "clave-de-prueba-1";
let dentist: User;
let clinicId: string;
let patientId: string;
let appointmentId: string;

/** Inserta una fila mínima de wa_outbound; los valores varían por parámetro. */
const insertOutbound = (id: string, kind: string, startsAt: string) =>
  sql(
    "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template) values ($1, $2, $3, $4, $5, '584141234567', $6, 'recordatorio')",
    [id, clinicId, appointmentId, patientId, kind, startsAt],
  );

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Migración", "J-9", { fullName: "Dra Migración", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  patientId = await createPatient(dentist, { full_name: "Ana Prueba", id_type: "V", id_number: "12345678", birth_date: "1990-01-01" });
  await createAppointment(dentist, { patientId }, { date: "2027-03-10", time: "09:00", minutes: 30, reason: "Control" });
  const [first] = await appointmentsOn(dentist, "2027-03-10");
  appointmentId = first.id;
  clinicId = (await sql<{ id: string }>("select id from clinics limit 1"))[0].id;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("migración 008_whatsapp", () => {
  it("queda registrada y crea las tres tablas wa_*", async () => {
    const migrations = (await sql<{ name: string }>("select name from schema_migrations")).map((r) => r.name);
    expect(migrations).toContain("008_whatsapp.sql");
    const tables = await sql<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = current_schema() and table_name in ('wa_outbound', 'wa_inbound', 'wa_optout') order by table_name",
    );
    expect(tables.map((r) => r.table_name)).toEqual(["wa_inbound", "wa_optout", "wa_outbound"]);
  });

  it("wa_outbound no admite dos recordatorios del mismo (cita, tipo, inicio)", async () => {
    await insertOutbound("wa-u-1", "r24", "2027-03-10T13:00:00Z");
    await expect(insertOutbound("wa-u-2", "r24", "2027-03-10T13:00:00Z")).rejects.toThrow(/duplicate key|unique/i);
    await insertOutbound("wa-u-3", "r2", "2027-03-10T13:00:00Z");
  });

  it("wa_inbound no admite dos eventos con el mismo event_key", async () => {
    await sql("insert into wa_inbound (id, event_key) values ('in-1', 'evt-1')");
    await expect(sql("insert into wa_inbound (id, event_key) values ('in-2', 'evt-1')")).rejects.toThrow(/duplicate key|unique/i);
  });

  it("wa_outbound rechaza un kind inválido", async () => {
    await expect(insertOutbound("wa-k-1", "x", "2027-03-10T14:00:00Z")).rejects.toThrow(/check/i);
  });
});
