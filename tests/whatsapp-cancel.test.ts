import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { changeStatus, createAppointment, reschedule } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { enqueueCancel } from "@/lib/whatsapp/queue";

// enqueueCancel real por defecto; en una prueba se fuerza un fallo.
vi.mock("@/lib/whatsapp/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/whatsapp/queue")>();
  return { ...actual, enqueueCancel: vi.fn(actual.enqueueCancel) };
});

const PASSWORD = "clave-de-prueba-1";
let dentist: User;
let clinicId = "";
let seq = 0;
let day = 0;

const nextDate = () => {
  day++;
  return `2031-${String(1 + Math.floor(day / 28)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`;
};

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Cancel", "J-11", { fullName: "Dra Cancel", username: "dra-cancel", password: PASSWORD });
  dentist = (await userBySession(await login("dra-cancel", PASSWORD)))!;
  clinicId = dentist.clinicId;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  vi.stubEnv("WHATSAPP_ENABLED", "true");
  await sql("delete from wa_outbound");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(enqueueCancel).mockClear();
});

/** Paciente (con o sin opt-in) y una cita Pendiente. */
async function citaConPaciente(optIn = true) {
  seq++;
  const local = String(seq).padStart(7, "0");
  const phone = `0414${local}`;
  const patientId = await createPatient(dentist, {
    full_name: `Paciente ${seq}`,
    id_type: "V",
    id_number: `8${local}`,
    birth_date: "1990-01-01",
    phone,
  });
  await sql("update patients set whatsapp_opt_in=$2 where id=$1", [patientId, optIn]);
  const apptId = await createAppointment(dentist, { patientId }, { date: nextDate(), time: "09:00", minutes: 30, reason: "Control" });
  return { patientId, apptId, to: `58${phone.slice(1)}` };
}

/** Inserta un recordatorio r24 o r2 ya enviado o en cola. */
async function recordatorio(c: { apptId: string; patientId: string; to: string }, kind: "r24" | "r2", status: "sent" | "queued") {
  await sql(
    `insert into wa_outbound (id, clinic_id, appointment_id, patient_id, kind, to_phone, appt_starts_at, template, status, sent_at)
     values ($1,$2,$3,$4,$5,$6,(select starts_at from appointments where id=$3),'recordatorio',$7::text,
             case when $7::text = 'sent' then now() else null end)`,
    [randomUUID(), clinicId, c.apptId, c.patientId, kind, c.to, status],
  );
}

const outboundOf = (apptId: string) =>
  sql<{ kind: string; status: string }>("select kind, status from wa_outbound where appointment_id=$1 order by kind", [apptId]);
const statusOf = async (apptId: string) => (await sql<{ status: string }>("select status from appointments where id=$1", [apptId]))[0].status;
const slot = () => ({ date: nextDate(), time: "10:00", minutes: 30, reason: "Control" });

describe("cancelar (Cancelada)", () => {
  it("con r24 enviado y opt-in: encola cancel y pasa los r2 pendientes a skipped", async () => {
    const c = await citaConPaciente();
    await recordatorio(c, "r24", "sent");
    await recordatorio(c, "r2", "queued");
    await changeStatus(dentist, c.apptId, "Cancelada");
    expect(await statusOf(c.apptId)).toBe("Cancelada");
    expect(await outboundOf(c.apptId)).toEqual([
      { kind: "cancel", status: "queued" },
      { kind: "r2", status: "skipped" },
      { kind: "r24", status: "sent" },
    ]);
  });

  it("sin r24 enviado no encola cancel (r24 en cola pasa a skipped)", async () => {
    const c = await citaConPaciente();
    await recordatorio(c, "r24", "queued");
    await recordatorio(c, "r2", "queued");
    await changeStatus(dentist, c.apptId, "Cancelada");
    expect(await statusOf(c.apptId)).toBe("Cancelada");
    expect(await outboundOf(c.apptId)).toEqual([
      { kind: "r2", status: "skipped" },
      { kind: "r24", status: "skipped" },
    ]);
  });

  it("sin opt-in no encola cancel aunque hubiera r24 enviado", async () => {
    const c = await citaConPaciente(false);
    await recordatorio(c, "r24", "sent");
    await changeStatus(dentist, c.apptId, "Cancelada");
    expect((await outboundOf(c.apptId)).map((r) => r.kind)).toEqual(["r24"]);
  });
});

describe("reprogramar", () => {
  it("cita vieja: solo skipped en r24/r2 pendientes, sin cancel", async () => {
    const c = await citaConPaciente();
    await recordatorio(c, "r24", "sent");
    await recordatorio(c, "r2", "queued");
    const newId = await reschedule(dentist, c.apptId, slot());
    expect(await statusOf(c.apptId)).toBe("Reprogramada");
    expect(await outboundOf(c.apptId)).toEqual([
      { kind: "r2", status: "skipped" },
      { kind: "r24", status: "sent" },
    ]);
    expect((await sql("select 1 from wa_outbound where kind='cancel'")).length).toBe(0);
    expect(newId).not.toBe(c.apptId);
  });
});

describe("WHATSAPP_ENABLED apagado", () => {
  it("cancelar y reprogramar no escriben nada en wa_outbound", async () => {
    vi.stubEnv("WHATSAPP_ENABLED", "false");
    const a = await citaConPaciente();
    const b = await citaConPaciente();
    await recordatorio(a, "r24", "sent");
    await recordatorio(a, "r2", "queued");
    await recordatorio(b, "r24", "sent");
    await recordatorio(b, "r2", "queued");
    const antes = await sql<{ id: string; status: string }>("select id, status from wa_outbound order by id");
    await changeStatus(dentist, a.apptId, "Cancelada");
    await reschedule(dentist, b.apptId, slot());
    expect(await statusOf(a.apptId)).toBe("Cancelada");
    expect(await statusOf(b.apptId)).toBe("Reprogramada");
    const despues = await sql<{ id: string; status: string }>("select id, status from wa_outbound order by id");
    expect(despues).toEqual(antes);
  });
});

describe("fallo de enqueueCancel", () => {
  it("no impide el cambio de estado a Cancelada", async () => {
    const c = await citaConPaciente();
    await recordatorio(c, "r24", "sent");
    vi.mocked(enqueueCancel).mockRejectedValueOnce(new Error("fallo simulado"));
    await expect(changeStatus(dentist, c.apptId, "Cancelada")).resolves.toBeUndefined();
    expect(await statusOf(c.apptId)).toBe("Cancelada");
  });

  it("no impide la reprogramación", async () => {
    const c = await citaConPaciente();
    vi.mocked(enqueueCancel).mockRejectedValueOnce(new Error("fallo simulado"));
    const newId = await reschedule(dentist, c.apptId, slot());
    expect(await statusOf(c.apptId)).toBe("Reprogramada");
    expect(await statusOf(newId)).toBe("Pendiente");
  });
});
