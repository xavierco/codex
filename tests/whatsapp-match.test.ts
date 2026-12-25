import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { createAppointment } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { matchByPhone, matchOutbound, outboundIdFromPayload, uniqueOrNull } from "@/lib/whatsapp/match";

const password = "clave-de-prueba-1";
let dentist: User;
let clinicId: string;
let day = 0;
const nextDate = () => {
  day++;
  return `2030-${String(1 + Math.floor(day / 28)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`;
};

/** Paciente con teléfono único; cita con starts_at relativo a now(); recordatorio enviado opcional. */
async function fixture(n: number, interval: string, status = "Pendiente", sent = true) {
  const local = String(n).padStart(7, "0");
  const phone = `0424${local}`;
  const from = `58${phone.slice(1)}`;
  const patientId = await createPatient(dentist, { full_name: `Match ${n}`, id_type: "V", id_number: `6${local}`, birth_date: "1990-01-01", phone });
  const apptId = await createAppointment(dentist, { patientId }, { date: nextDate(), time: "09:00", minutes: 30, reason: "Control" });
  await sql("update appointments set starts_at = now() + $2::interval, status = $3 where id = $1", [apptId, interval, status]);
  const outId = `wa-m-${local}`;
  const wamid = `wamid.m${local}`;
  if (sent) {
    await sql(
      "insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, wamid) values ($1,$2,$3,$4,'r24',$5,(select starts_at from appointments where id=$3),'recordatorio','sent',$6)",
      [outId, clinicId, apptId, patientId, from, wamid],
    );
  }
  return { from, apptId, outId, wamid };
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Match", "J-8", { fullName: "Dra Match", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  clinicId = (await sql<{ id: string }>("select id from clinics limit 1"))[0].id;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("funciones puras de asociación", () => {
  it("uniqueOrNull solo devuelve con exactamente un elemento", () => {
    expect(uniqueOrNull([])).toBeNull();
    expect(uniqueOrNull([1])).toBe(1);
    expect(uniqueOrNull([1, 2])).toBeNull();
  });

  it("extrae el id de outbound solo de payloads de botón válidos", () => {
    expect(outboundIdFromPayload("o:wa-m-0000001:confirm")).toBe("wa-m-0000001");
    expect(outboundIdFromPayload("o:corto:confirm")).toBeNull();
    expect(outboundIdFromPayload("o:wa-m-0000001:borrar")).toBeNull();
    expect(outboundIdFromPayload(undefined)).toBeNull();
  });
});

describe("matchOutbound", () => {
  it("botón: exige que to_phone coincida con el remitente", async () => {
    const f = await fixture(101, "2 hours");
    expect(await matchOutbound(sql, f.from, `o:${f.outId}:confirm`, undefined)).toMatchObject({ outboundId: f.outId, via: "button" });
    expect(await matchOutbound(sql, "584120000000", `o:${f.outId}:confirm`, undefined)).toBeNull();
  });

  it("contexto: asocia por wamid solo al mismo teléfono", async () => {
    const f = await fixture(102, "2 hours");
    expect(await matchOutbound(sql, f.from, undefined, f.wamid)).toMatchObject({ outboundId: f.outId, via: "context" });
    expect(await matchOutbound(sql, "584120000000", undefined, f.wamid)).toBeNull();
  });
});

describe("matchByPhone (texto libre)", () => {
  it("asocia cuando hay exactamente una cita activa en 48 h y un recordatorio enviado", async () => {
    const f = await fixture(103, "5 hours");
    expect(await matchByPhone(sql, f.from)).toMatchObject({ appointmentId: f.apptId, via: "phone" });
  });

  it("no asocia cuando la cita está fuera de las 48 h", async () => {
    const f = await fixture(104, "50 hours");
    expect(await matchByPhone(sql, f.from)).toBeNull();
  });

  it("no asocia sin recordatorio enviado", async () => {
    const f = await fixture(105, "5 hours", "Pendiente", false);
    expect(await matchByPhone(sql, f.from)).toBeNull();
  });

  it("no asocia si hay dos citas activas en 48 h", async () => {
    const f = await fixture(106, "5 hours");
    const id2 = await createAppointment(dentist, { patientId: (await sql<{ patient_id: string }>("select patient_id from appointments where id=$1", [f.apptId]))[0].patient_id }, { date: nextDate(), time: "09:00", minutes: 30, reason: "Otra" });
    await sql("update appointments set starts_at = now() + interval '9 hours' where id=$1", [id2]);
    expect(await matchByPhone(sql, f.from)).toBeNull();
  });
});
