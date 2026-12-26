import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { changeStatus, createAppointment, reschedule } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { messageText, whatsappLink, whatsappNumber } from "@/lib/messages";
import {
  allowWhatsapp, contactOf, dayVisits, dueReminders, lateVisits, markSent, messageData, missedVisits, nextBusyDay, reminderDue, Visit, visitById,
} from "@/lib/reminders";
import { DEFAULT_HOURS, freeSlots, isHoliday, saveHours } from "@/lib/schedule";
import { caracasInstant } from "@/lib/time";

let dentist: User;
let assistant: User;
// Viernes 5 de marzo de 2027, 10:00 en Caracas.
const now = caracasInstant("2027-03-05", "10:00")!;
const at = (day: string, time: string) => caracasInstant(day, time)!;
const book = (name: string, day: string, time: string, extra: Record<string, unknown> = {}) =>
  createAppointment(dentist, { newPatient: { full_name: name, phone: "0414-1234567", ...extra } }, { date: day, time, minutes: 60, reason: "Endodoncia" });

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

const visit = (hoursLeft: number, more: Partial<Visit> = {}): Visit => ({
  id: "c", patient_id: "p", patient_name: "Ana Pérez", phone: "+584141234567", guardian_name: null, guardian_phone: null, whatsapp_opt_in: true,
  starts_at: new Date(now.getTime() + hoursLeft * 3_600_000), ends_at: now, created_at: new Date(now.getTime() - 72 * 3_600_000),
  status: "Pendiente", reason: "Endodoncia", doctor_id: null, sent: {}, ...more,
});

describe("cuándo toca cada recordatorio", () => {
  it("un día antes y dos horas antes", () => {
    expect(reminderDue(visit(25), now)).toBeNull();
    expect(reminderDue(visit(24), now)).toBe("24h");
    expect(reminderDue(visit(24, { sent: { "24h": now } }), now)).toBeNull();
    expect(reminderDue(visit(3), now)).toBeNull();
    expect(reminderDue(visit(2, { sent: { "24h": now } }), now)).toBe("2h");
    expect(reminderDue(visit(1, { sent: { "2h": now } }), now)).toBeNull();
    expect(reminderDue(visit(-1), now)).toBeNull();
    expect(reminderDue(visit(1, { status: "Cancelada" }), now)).toBeNull();
  });

  it("En camino no recibe recordatorios", () => {
    expect(reminderDue(visit(2, { status: "En camino" }), now)).toBeNull();
    expect(reminderDue(visit(20, { status: "En camino" }), now)).toBeNull();
  });

  it("no manda el de 24 h si la cita se acaba de crear", () => {
    expect(reminderDue(visit(20, { created_at: now }), now)).toBeNull();
    expect(reminderDue(visit(2, { created_at: now }), now)).toBe("2h");
  });
});

describe("mensajes", () => {
  const data = { clinic: "Consultorio Sonrisa", address: "Av. Principal", to: "María Pérez", about: "", startsAt: at("2027-03-06", "09:00") };

  it("dicen cuándo, sin motivo clínico", () => {
    const text = messageText("24h", data, now);
    expect(text).toMatch(/^(Buenos días|Buenas tardes|Buenas noches), \*María Pérez\*\.[\s\S]*su cita en Consultorio Sonrisa:\n📅 \*mañana sábado, 6 de marzo\* a las \*9:00/);
    expect(text).toContain("¿Nos confirma");
    expect(messageText("24h", { ...data, confirmed: true }, now)).not.toContain("¿Nos confirma");
    expect(messageText("2h", { ...data, startsAt: at("2027-03-05", "12:00") }, now)).toContain("*hoy* a las *12:00");
    for (const kind of ["24h", "2h", "nueva_fecha", "reprogramar"] as const) expect(messageText(kind, data, now)).not.toMatch(/\.\*?\./);
    expect(messageText("24h", data, at("2027-03-05", "09:00"))).toMatch(/^Buenos días, \*María Pérez\*\./);
    expect(messageText("24h", data, at("2027-03-05", "15:00"))).toMatch(/^Buenas tardes/);
    expect(messageText("24h", data, at("2027-03-05", "20:00"))).toMatch(/^Buenas noches/);
    expect(messageText("24h", data, now)).toContain("¡Le esperamos!\nSaludos cordiales,\n*Consultorio Sonrisa*");
    expect(messageText("reprogramar", { ...data, slots: [at("2027-03-08", "08:00")] }, now)).toContain("• *lunes, 8 de marzo, 8:00");
  });

  it("al representante le habla de la cita del niño", () => {
    const child = visit(5, { phone: null, guardian_phone: "+584160000000", guardian_name: "Dra. Luisa Gómez", patient_name: "Ana Gómez" });
    const { to, about, phone } = contactOf(child);
    expect(phone).toBe("+584160000000");
    expect(messageText("2h", { ...data, to, about }, now)).toMatch(/, \*Dra\. Luisa Gómez\*\.[\s\S]*la cita de Ana Gómez en/);
  });

  it("no ofrece WhatsApp a un fijo", () => {
    expect(whatsappNumber("+582121234567")).toBeNull();
    expect(whatsappNumber("+584141234567")).toBe("584141234567");
    expect(whatsappNumber(null)).toBeNull();
    expect(whatsappLink("58414", "a & b\nc")).toBe("https://wa.me/58414?text=a%20%26%20b%0Ac");
  });
});

describe("envíos y listas", () => {
  it("solo con permiso del paciente, y deja de estar pendiente al enviarlo", async () => {
    const id = await book("Carlos Ruiz", "2027-03-05", "11:30");
    expect((await dueReminders(dentist, now)).map((d) => d.kind)).toEqual(["2h"]);
    await expect(markSent(assistant, id, "2h")).rejects.toThrow("no ha aceptado");
    await allowWhatsapp(assistant, (await visitById(dentist, id))!.patient_id);
    await markSent(assistant, id, "2h");
    expect(await dueReminders(dentist, now)).toEqual([]);
    expect((await visitById(dentist, id))!.sent["2h"]).toBeInstanceOf(Date);
    expect((await messageData(dentist, (await visitById(dentist, id))!)).clinic).toBe("Consultorio Test");
  });

  it("el viernes muestra el lunes y pregunta por los que no llegaron", async () => {
    await book("Lunes Uno", "2027-03-08", "09:00");
    expect(await nextBusyDay(dentist, now)).toBe("2027-03-08");
    expect((await dayVisits(dentist, "2027-03-08")).map((v) => v.patient_name)).toEqual(["Lunes Uno"]);
    await book("Tarde Hoy", "2027-03-05", "08:00");
    expect((await lateVisits(dentist, now)).map((v) => v.patient_name)).toEqual(["Tarde Hoy"]);
  });

  it("una ausencia sale de la lista al darle otra cita", async () => {
    const missed = await book("Falto Mendez", "2027-03-04", "09:00");
    await changeStatus(dentist, missed, "No asistió", now);
    expect((await missedVisits(dentist, now)).map((v) => v.id)).toEqual([missed]);
    await reschedule(dentist, missed, { date: "2027-03-09", time: "09:00", minutes: 60, reason: "" });
    expect(await missedVisits(dentist, now)).toEqual([]);
  });
});

describe("horarios libres", () => {
  it("no propone feriados nacionales, fijos ni movibles", async () => {
    // En 2027: carnaval 8 y 9 de febrero, jueves y viernes santos 25 y 26 de marzo.
    for (const day of ["2027-02-08", "2027-02-09", "2027-03-25", "2027-03-26", "2027-04-19", "2026-12-25"]) expect(isHoliday(day)).toBe(true);
    expect(isHoliday("2027-02-10")).toBe(false);
    expect((await freeSlots(dentist, 60, 1, at("2027-03-24", "10:00")))[0].date).toBe("2027-03-29");
  });

  it("respetan días, descanso y citas tomadas", async () => {
    // Desde mañana (sábado): el primer día hábil es el lunes 8, con 09:00–10:00 ocupado.
    const slots = await freeSlots(dentist, 60, 4, now);
    expect(slots.map((s) => `${s.date} ${s.time}`)).toEqual(["2027-03-08 08:00", "2027-03-08 13:00", "2027-03-09 08:00", "2027-03-09 13:00"]);
  });

  it("los guarda solo el odontólogo y revisa que tengan sentido", async () => {
    expect(() => saveHours(assistant, DEFAULT_HOURS)).toThrow();
    expect(() => saveHours(dentist, { ...DEFAULT_HOURS, days: [] })).toThrow("al menos un día");
    expect(() => saveHours(dentist, { ...DEFAULT_HOURS, to: "07:00" })).toThrow("no es válido");
    expect(() => saveHours(dentist, { ...DEFAULT_HOURS, breakTo: "" })).toThrow("descanso");
    await saveHours(dentist, { days: [6], from: "09:00", to: "11:00", breakFrom: "", breakTo: "" });
    expect((await freeSlots(dentist, 60, 2, now)).map((s) => `${s.date} ${s.time}`)).toEqual(["2027-03-06 09:00", "2027-03-13 09:00"]);
    const [row] = await sql<{ hours: { days: number[] } }>("select hours from clinics");
    expect(row.hours.days).toEqual([6]);
  });
});
