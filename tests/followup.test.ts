import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { changeStatus, createAppointment } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addMissedCall, dormantPatients, getCall, markFollowUp, openCalls, resolveCall, stopMessages } from "@/lib/followup";
import { callBackText, controlText } from "@/lib/messages";
import { createPatient, getPatient, updatePatient } from "@/lib/patients";
import { caracasInstant } from "@/lib/time";

let dentist: User;
let assistant: User;
const now = caracasInstant("2027-09-01", "10:00")!;

async function attended(name: string, day: string, extra: Record<string, unknown> = {}) {
  const patientId = await createPatient(dentist, { full_name: name, phone: "0414-1234567", ...extra });
  const id = await createAppointment(dentist, { patientId }, { date: day, time: "09:00", minutes: 30, reason: "Endodoncia" });
  await changeStatus(dentist, id, "En sala");
  await changeStatus(dentist, id, "Atendida");
  return patientId;
}

const names = async (months = 6) => (await dormantPatients(dentist, months, now)).pending.map((p) => p.full_name);

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const password = "clave-de-prueba-1";
  await setupClinic("Consultorio Test", "", { fullName: "Dra Prueba", username: "dra", password });
  dentist = (await userBySession(await login("dra", password)))!;
  await addAssistant(dentist, { fullName: "Asistente Prueba", username: "asis", password });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  assistant = (await userBySession(await login("asis", password)))!;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("pacientes sin control reciente", () => {
  let old: string;

  it("lista solo a quien lleva el plazo sin venir y no tiene cita", async () => {
    old = await attended("Vieja Paciente", "2027-01-10", { whatsapp_opt_in: true });
    await attended("Reciente Paciente", "2027-07-01", { whatsapp_opt_in: true });
    const booked = await attended("Con Cita", "2027-01-11", { whatsapp_opt_in: true });
    await createAppointment(dentist, { patientId: booked }, { date: "2027-09-20", time: "09:00", minutes: 30, reason: "" });
    expect(await names()).toEqual(["Vieja Paciente"]);
    expect(await names(12)).toEqual([]);
  });

  it("tras invitar deja de proponerlo por 90 días", async () => {
    await markFollowUp(assistant, old);
    const after = await dormantPatients(dentist, 6, new Date());
    expect(after.pending.map((p) => p.full_name)).not.toContain("Vieja Paciente");
  });

  it("sin permiso no se puede escribir, y quien pide que no le escriban desaparece", async () => {
    const silent = await attended("Sin Permiso", "2027-02-01");
    await expect(markFollowUp(dentist, silent)).rejects.toThrow("no ha aceptado");
    expect(await names()).toContain("Sin Permiso");
    await stopMessages(dentist, silent);
    expect(await names()).not.toContain("Sin Permiso");
  });

  it("editar la ficha no borra la negativa; desmarcar retira el permiso", async () => {
    const id = await createPatient(dentist, { full_name: "Permisos Varios" });
    const save = (on: boolean) => updatePatient(dentist, id, { full_name: "Permisos Varios", whatsapp_opt_in: on });
    const value = async () => (await getPatient(dentist, id))!.whatsapp_opt_in;
    await save(false);
    expect(await value()).toBeNull();
    await save(true);
    expect(await value()).toBe(true);
    await save(false);
    expect(await value()).toBe(false);
    await save(false);
    expect(await value()).toBe(false);
  });

  it("los mensajes no dicen nada clínico y dejan salirse", () => {
    const text = controlText({ clinic: "Consultorio Test", to: "Luisa Gómez", about: "Ana Gómez" });
    expect(text).toContain(", *Luisa Gómez*.");
    expect(text).toContain("la última visita de Ana");
    expect(text).toContain("no recibir estos avisos");
    expect(text).not.toContain("Endodoncia");
    expect(callBackText("Consultorio Test", "")).toMatch(/^(Buenos días|Buenas tardes|Buenas noches)\. Esperamos[\s\S]*Le escribimos de Consultorio Test/);
  });
});

describe("llamadas por devolver", () => {
  it("enlaza al paciente solo si el número es de una persona, sin duplicar", async () => {
    await createPatient(dentist, { full_name: "Unico Dueno", phone: "0412-5550000" });
    const known = await addMissedCall(assistant, { phone: "0412 555 00 00", name: "", note: "Llamó al mediodía" });
    expect((await getCall(dentist, known))!.patient_name).toBe("Unico Dueno");
    expect(() => addMissedCall(dentist, { phone: "123", name: "", note: "" })).toThrow("no es válido");
    await expect(addMissedCall(dentist, { phone: "0412-5550000", name: "", note: "" })).rejects.toThrow("ya está en la lista");
    // Varios pacientes comparten 0414-1234567 en esta prueba.
    const shared = await addMissedCall(dentist, { phone: "0414-1234567", name: "Alguien", note: "" });
    expect((await getCall(dentist, shared))!.patient_id).toBeNull();
  });

  it("al resolverla sale de la lista", async () => {
    const [first] = await openCalls(dentist);
    await resolveCall(assistant, first.id);
    await expect(resolveCall(dentist, first.id)).rejects.toThrow("ya estaba resuelta");
    expect((await openCalls(dentist)).map((c) => c.id)).not.toContain(first.id);
  });
});
