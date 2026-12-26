/** Horario común bot/panel, cobros sin duplicados, marca de lista de espera y médico al reprogramar (Meta). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import PrivacidadPage from "@/app/(publico)/privacidad/page";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import { changeStatus, createAppointment } from "@/lib/appointments";
import { addPayment, createCharge, getCharge } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql, transaction } from "@/lib/db";
import { opKeyFor } from "@/lib/op-key";
import { createPatient } from "@/lib/patients";
import { DEFAULT_HOURS } from "@/lib/schedule";
import { addDays, caracasInstant, dateKey } from "@/lib/time";
import { moveByPatient, type Target } from "@/lib/whatsapp/actions";
import { DEFAULT_HOURS as BOT_HOURS } from "../wa-worker/src/availability";

let dentist: User;
let patientId = "";

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Fixes", "", { fullName: "Dra Prueba", username: "dra", password: "clave-de-prueba-1" });
  dentist = (await userBySession(await login("dra", "clave-de-prueba-1")))!;
  patientId = await createPatient(dentist, { full_name: "Paciente Inventado" });
}, 60_000);
afterAll(closeDb);

const count = async (table: string) => (await sql<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n;
const payment = { method: "efectivo_usd", amount: "10", rate: "100" };
const charge = (opKey?: string) => createCharge(dentist, { patientId, rate: "100", items: [{ name: "Consulta", usd: "30" }], payment, opKey });

it("el horario predeterminado del bot es el del panel", () => expect(BOT_HOURS).toEqual(DEFAULT_HOURS));

describe("cobros y pagos sin duplicados", () => {
  it("la misma clave devuelve el cobro y el pago ya guardados, también a la vez", async () => {
    const [a, b] = await Promise.all([charge("clave-cobro-1"), charge("clave-cobro-1")]);
    expect(b).toBe(a);
    expect(await count("charges")).toBe(1);
    expect(await count("payments")).toBe(1);
    const first = await addPayment(dentist, a, payment, "clave-pago-1");
    expect(await addPayment(dentist, a, payment, "clave-pago-1")).toBe(first);
    expect((await getCharge(dentist, a))!.paid_usd_cents).toBe(2000);
    // El reintento del último abono no falla aunque ya no quede saldo.
    const last = await addPayment(dentist, a, payment, "clave-pago-2");
    expect(await addPayment(dentist, a, payment, "clave-pago-2")).toBe(last);
    expect(await count("payments")).toBe(3);
  });
  it("sin clave (pantallas anteriores) o con otra, se guarda cada vez; un error no gasta la clave", async () => {
    const before = await count("charges");
    await charge();
    await charge();
    await expect(createCharge(dentist, { patientId, rate: "100", items: [{ name: "X", usd: "nada" }], opKey: "clave-cobro-2" })).rejects.toThrow();
    await charge("clave-cobro-2");
    expect(await count("charges")).toBe(before + 3);
  });
  it("el formulario repite la clave solo si no cambió nada", () => {
    const form = (amount: string) => {
      const f = new FormData();
      f.set("amount", amount);
      return f;
    };
    const one = opKeyFor(null, form("10"));
    expect(opKeyFor(one, form("10")).key).toBe(one.key);
    expect(opKeyFor(one, form("11")).key).not.toBe(one.key);
  });
});

const day = addDays(dateKey(), 3);
const slot = (time: string, doctorId?: string) => ({ date: day, time, minutes: 30, reason: "Control", doctorId, otraEseDia: day });
const pending = async (id: string) => (await sql<{ waitlist_pending: boolean }>("select waitlist_pending from appointments where id=$1", [id]))[0].waitlist_pending;

it("cancelar en el panel marca el rato para la lista de espera solo con WhatsApp encendido", async () => {
  const off = await createAppointment(dentist, { patientId }, slot("08:00"));
  await changeStatus(dentist, off, "Cancelada");
  expect(await pending(off)).toBe(false);
  await sql("insert into wa_sessions (clinic_id, enabled) values ($1,true)", [dentist.clinicId]);
  const on = await createAppointment(dentist, { patientId }, slot("09:00"));
  await changeStatus(dentist, on, "Confirmada");
  expect(await pending(on)).toBe(false);
  await changeStatus(dentist, on, "Cancelada");
  expect(await pending(on)).toBe(true);
});

it("Meta: reprogramar conserva el médico aunque el dueño esté ocupado a esa hora", async () => {
  await sql("insert into doctors (id, clinic_id, full_name) values ('med-2',$1,'Dr Segundo')", [dentist.clinicId]);
  await createAppointment(dentist, { patientId }, slot("15:00", ""));
  const id = await createAppointment(dentist, { patientId }, slot("10:00", "med-2"));
  const target: Target = { outboundId: "x", appointmentId: id, clinicId: dentist.clinicId, createdBy: dentist.id, reason: "Control", minutes: 30, doctorId: "med-2", movable: true };
  const moved = await transaction((q) => moveByPatient(q, target, caracasInstant(day, "15:00")!));
  expect(moved).not.toBeNull();
  const [row] = await sql<{ doctor_id: string }>("select doctor_id from appointments where id=$1", [moved]);
  expect(row.doctor_id).toBe("med-2");
});

it("privacidad informa el Asistente IA", () => {
  const html = renderToStaticMarkup(createElement(PrivacidadPage));
  expect(html).toContain("Asistente IA de WhatsApp");
  expect(html).toContain("Anthropic");
  expect(html).toContain("gestionar citas y responder consultas");
});
