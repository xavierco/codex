/** El mismo paciente dos veces el mismo día: se pregunta antes de guardar. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { createAppointmentAction, rescheduleAction } from "@/app/actions";
import { createSession, setupClinic, userBySession } from "@/lib/accounts";
import { changeStatus, createAppointment, reschedule, type Slot, YaTieneCita } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createPatient } from "@/lib/patients";
import { addDays, dateKey } from "@/lib/time";

let dueno: User, ana = "", luis = "";
const dia = addDays(dateKey(), 3);
const hueco = (time: string, extra: Partial<Slot> = {}): Slot => ({ date: dia, time, minutes: 30, reason: "Control", ...extra });
const cita = (patientId: string, slot: Slot, quien = dueno) => createAppointment(quien, { patientId }, slot);
const cuantas = async () => (await sql<{ n: number }>("select count(*)::int as n from appointments"))[0].n;
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ patient_id: ana, date: dia, time: "13:00", minutes: "30", reason: "Limpieza", ...campos })) f.set(k, v);
  return f;
};

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Doble", "", { fullName: "Dra. Marta Doble", username: "duena", password: "clave-larga-1" });
  sesion.token = await createSession(id);
  dueno = (await userBySession(sesion.token))!;
  ana = await createPatient(dueno, { full_name: "Ana Inventada" });
  luis = await createPatient(dueno, { full_name: "Luis Inventado" });
});
beforeEach(async () => {
  await sql("update appointments set rescheduled_from=null");
  await sql("delete from appointments");
});
afterAll(closeDb);

describe("dos citas el mismo día", () => {
  it("pregunta con la hora y el motivo de la que ya tiene, y no guarda nada", async () => {
    await cita(ana, hueco("09:00"));
    const error = await cita(ana, hueco("13:00")).catch((e) => e);
    expect(error).toBeInstanceOf(YaTieneCita);
    expect(error.message).toMatch(/^Ana Inventada ya tiene una cita ese día: 9:00\sa\.\sm\. – 9:30\sa\.\sm\., Control\.$/);
    expect(error.dia).toBe(dia);
    expect(await cuantas()).toBe(1);
  });

  it("confirmada para ese día se guarda; una confirmación de otro día no vale", async () => {
    await cita(ana, hueco("09:00"));
    await expect(cita(ana, hueco("13:00", { otraEseDia: addDays(dia, 1) }))).rejects.toThrow(YaTieneCita);
    await cita(ana, hueco("13:00", { otraEseDia: dia }));
    expect(await cuantas()).toBe(2);
  });

  it("otro día, otro paciente o una cancelada no preguntan", async () => {
    const primera = await cita(ana, hueco("09:00"));
    await cita(ana, hueco("09:00", { date: addDays(dia, 1) }));
    await cita(luis, hueco("11:00"));
    await changeStatus(dueno, primera, "Cancelada");
    await cita(ana, hueco("13:00"));
    expect(await cuantas()).toBe(4);
  });

  it("el choque de horario sigue avisando primero, como antes", async () => {
    await cita(ana, hueco("09:00"));
    await expect(cita(ana, hueco("09:15"))).rejects.toThrow("Choca con la cita de Ana Inventada");
  });

  it("dos envíos a la vez guardan una sola", async () => {
    const r = await Promise.allSettled([cita(ana, hueco("09:00")), cita(ana, hueco("13:00"))]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await cuantas()).toBe(1);
  });

  it("al reprogramar no se cuenta a sí misma; a un día con otra cita pregunta y no cambia nada", async () => {
    const sola = await cita(ana, hueco("09:00"));
    const movida = await reschedule(dueno, sola, hueco("10:00")); // mismo día, ella sola
    const manana = await cita(ana, hueco("09:00", { date: addDays(dia, 1) }));
    await expect(reschedule(dueno, manana, hueco("13:00"))).rejects.toThrow(YaTieneCita);
    expect((await sql<{ status: string }>("select status from appointments where id=$1", [manana]))[0].status).toBe("Pendiente");
    expect(await cuantas()).toBe(3);
    await reschedule(dueno, manana, hueco("13:00", { otraEseDia: dia }));
    // La «Reprogramada» de ese día ya no cuenta.
    await changeStatus(dueno, movida, "Cancelada");
    expect(await cuantas()).toBe(4);
  });

  it("las citas de otro consultorio nunca se cruzan", async () => {
    await cita(ana, hueco("09:00"));
    const otro = (await userBySession(await createSession(await setupOtro())))!;
    await cita(await createPatient(otro, { full_name: "Ana Inventada" }), hueco("13:00"), otro);
    await expect(cita(ana, hueco("15:00"), otro)).rejects.toThrow("Paciente no encontrado.");
  });

  it("desde los formularios: devuelve la pregunta y con «Sí, agendar otra» guarda", async () => {
    await cita(ana, hueco("09:00"));
    const r = await createAppointmentAction({}, formulario({}));
    expect(r.repetida?.dia).toBe(dia);
    expect(r.repetida?.aviso).toContain("ya tiene una cita ese día");
    expect(r.error).toBe("");
    expect(await cuantas()).toBe(1);
    await expect(createAppointmentAction({}, formulario({ otra_ese_dia: dia }))).rejects.toThrow(`REDIRIGE /?dia=${dia}`);
    const lejos = await cita(ana, hueco("09:00", { date: addDays(dia, 2) }));
    expect((await rescheduleAction(lejos, {}, formulario({ time: "16:00" }))).repetida?.dia).toBe(dia);
    await expect(rescheduleAction(lejos, {}, formulario({ time: "16:00", otra_ese_dia: dia }))).rejects.toThrow("REDIRIGE /citas/");
  });
});

/** Un segundo consultorio en la misma base. */
async function setupOtro() {
  const { newId } = await import("@/lib/core");
  const clinica = newId("cli"), usuario = newId("usr");
  await sql("insert into clinics (id, name, rif) values ($1,'Otro consultorio','')", [clinica]);
  await sql("insert into users (id, clinic_id, username, full_name, role, password_hash) values ($1,$2,'otra','Dr. Otro','odontologo','x')", [usuario, clinica]);
  return usuario;
}
