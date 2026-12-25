import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { appointmentsOn, changeStatus, createAppointment, reschedule } from "@/lib/appointments";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addAttachment, detectMime, readAttachment, signConsent } from "@/lib/documents";
import { addAddendum, addToothRecord, addVisit, patientHistory } from "@/lib/history";
import { chartState } from "@/lib/odontogram";
import { createPatient, getPatient, normalizePhone, searchPatients } from "@/lib/patients";
import { ageOn, caracasInstant, dateKey } from "@/lib/time";

let dentist: User;
let assistant: User;
const day = "2027-03-10";
const slot = (time: string, minutes = 60) => ({ date: day, time, minutes, reason: "Control", otraEseDia: day });
const visit = { reason: "Control", findings: "Placa", diagnosis: "", treatment: "Profilaxis", indications: "", next_step: "" };

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const password = "clave-de-prueba-1";
  await setupClinic("Consultorio Test", "", { fullName: "Dra Prueba", username: "dra", password });
  dentist = (await userBySession(await login("DRA", password)))!;
  await addAssistant(dentist, { fullName: "Asistente Prueba", username: "asis", password });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  assistant = (await userBySession(await login("asis", password)))!;
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("reglas básicas", () => {
  it("usa la hora de Caracas (UTC-4)", () => {
    expect(caracasInstant("2027-03-10", "09:00")!.toISOString()).toBe("2027-03-10T13:00:00.000Z");
    expect(dateKey(new Date("2027-03-11T02:00:00Z"))).toBe("2027-03-10");
    expect(caracasInstant("2027-02-30", "09:00")).toBeNull();
    expect(ageOn("2000-03-11", "2027-03-10")).toBe(26);
  });

  it("normaliza teléfonos venezolanos", () => {
    expect(normalizePhone("0414-123.45.67")).toBe("+584141234567");
    expect(normalizePhone("+57 300 123 4567")).toBe("+573001234567");
    expect(normalizePhone("12345")).toBeNull();
  });

  it("reconoce archivos por su contenido", () => {
    expect(detectMime(new Uint8Array([0xff, 0xd8, 0xff, 0x00]))).toBe("image/jpeg");
    expect(detectMime(new TextEncoder().encode("<script>"))).toBeNull();
  });

  it("limita los intentos de ingreso", async () => {
    for (let i = 0; i < 5; i++) await expect(login("nadie", "x")).rejects.toThrow("incorrectos");
    await expect(login("nadie", "x")).rejects.toThrow("Demasiados");
  });

  it("no permite configurar dos veces", async () => {
    await expect(setupClinic("Otro", "", { fullName: "Intruso", username: "intruso", password: "12345678" })).rejects.toThrow("ya está configurado");
  });
});

describe("pacientes y agenda", () => {
  it("no duplica cédulas y busca sin acentos", async () => {
    await createPatient(dentist, { full_name: "José Núñez", id_type: "V", id_number: "12.345.678" });
    await expect(createPatient(dentist, { full_name: "Otro Nombre", id_type: "V", id_number: "12345678" })).rejects.toThrow("Ya existe");
    expect((await searchPatients(assistant, "jose nunez")).map((p) => p.full_name)).toContain("José Núñez");
    expect(await searchPatients(assistant, "12345678")).toHaveLength(1);
  });

  it("agenda un paciente nuevo como provisional y rechaza solapes", async () => {
    await createAppointment(assistant, { newPatient: { full_name: "Paciente Nuevo", phone: "04141112233" } }, slot("09:00"));
    const [first] = await appointmentsOn(assistant, day);
    expect(first.provisional).toBe(true);
    await expect(createAppointment(dentist, { patientId: first.patient_id }, slot("09:30", 30))).rejects.toThrow("Choca");
    await expect(createAppointment(dentist, { patientId: first.patient_id }, slot("08:30", 45))).rejects.toThrow("Choca");
    await createAppointment(dentist, { patientId: first.patient_id }, slot("10:00", 30));
    expect(await appointmentsOn(dentist, day)).toHaveLength(2);
  });

  it("un solape rechazado no deja un paciente huérfano", async () => {
    const before = (await searchPatients(dentist, "")).length;
    await expect(createAppointment(dentist, { newPatient: { full_name: "No Debe Quedar" } }, slot("09:15"))).rejects.toThrow("Choca");
    expect((await searchPatients(dentist, "")).length).toBe(before);
  });

  it("solo una de dos reservas simultáneas gana", async () => {
    const results = await Promise.allSettled([
      createAppointment(dentist, { newPatient: { full_name: "Uno A la vez" } }, slot("14:00")),
      createAppointment(assistant, { newPatient: { full_name: "Dos A la vez" } }, slot("14:00")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("aplica estados y conserva la inasistencia al reprogramar", async () => {
    const [first] = await appointmentsOn(dentist, day);
    await expect(changeStatus(dentist, first.id, "Atendida")).rejects.toThrow("no puede pasar");
    await expect(changeStatus(dentist, first.id, "No asistió", new Date("2027-03-01T00:00:00Z"))).rejects.toThrow("no ha comenzado");
    await changeStatus(dentist, first.id, "No asistió", new Date("2027-03-11T00:00:00Z"));
    await reschedule(dentist, first.id, { date: "2027-03-12", time: "09:00", minutes: 45, reason: "Control" });
    expect((await appointmentsOn(dentist, day))[0].status).toBe("No asistió");
    await expect(reschedule(dentist, first.id, slot("16:00"))).rejects.toThrow("ya fue reprogramada");
  });

  it("libera el horario de una cita cancelada", async () => {
    const list = await appointmentsOn(dentist, day);
    const ten = list.find((a) => new Date(a.starts_at).toISOString() === "2027-03-10T14:00:00.000Z")!;
    await changeStatus(assistant, ten.id, "Cancelada");
    await createAppointment(dentist, { patientId: ten.patient_id }, slot("10:00", 30));
  });
});

describe("historia clínica", () => {
  let patientId: string;
  beforeAll(async () => {
    patientId = await createPatient(dentist, { full_name: "Historia Prueba", birth_date: "2015-01-01" });
  });

  it("la asistente no entra a la historia", async () => {
    expect(() => addVisit(assistant, patientId, visit)).toThrow("Solo el odontólogo");
    await expect(patientHistory(assistant, patientId)).rejects.toThrow("Solo el odontólogo");
    expect((await getPatient(assistant, patientId))!.full_name).toBe("Historia Prueba");
  });

  it("guarda evoluciones encadenadas que no se pueden alterar", async () => {
    const id = await addVisit(dentist, patientId, visit);
    await addVisit(dentist, patientId, { ...visit, reason: "Segunda" });
    await addAddendum(dentist, id, "Aclaratoria");
    const history = await patientHistory(dentist, patientId);
    expect(history.intact).toBe(true);
    expect(history.visits.map((v) => v.reason)).toEqual(["Segunda", "Control"]);
    expect(history.addenda).toHaveLength(1);
    await expect(sql("update visits set findings='otro' where id=$1", [id])).rejects.toThrow("no se modifica");
    await expect(sql("delete from visits where id=$1", [id])).rejects.toThrow("no se modifica");
  });

  it("calcula el odontograma a partir de los registros", async () => {
    await addToothRecord(dentist, patientId, 36, "O", "caries");
    await addToothRecord(dentist, patientId, 36, "M", "caries");
    await addToothRecord(dentist, patientId, 36, "O", "obturado");
    await addToothRecord(dentist, patientId, 36, "M", "sano");
    await addToothRecord(dentist, patientId, 36, null, "endodoncia");
    const rows = await sql<{ tooth: number; surface: "O" | "M" | null; condition: string }>(
      "select tooth, surface, condition from tooth_records order by seq",
    );
    expect(chartState(rows).get(36)).toEqual({ whole: "endodoncia", surfaces: { O: "obturado" } });
    expect(() => addToothRecord(dentist, patientId, 99, null, "ausente")).toThrow();
    expect(() => addToothRecord(dentist, patientId, 36, "O", "implante")).toThrow();
  });

  it("guarda y devuelve el mismo archivo", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const id = await addAttachment(dentist, patientId, { kind: "radiografia", title: "Rx", fromPatient: false, bytes });
    const file = (await readAttachment(dentist, id))!;
    expect([...file.content]).toEqual([...bytes]);
    expect(file.mime).toBe("image/png");
  });

  it("exige representante para menores", async () => {
    const input = { title: "T", body: "B", signerName: "Madre Prueba", signerId: "V-1", relationship: "paciente", signature: "data:image/png;base64,AAAA" };
    await expect(signConsent(dentist, patientId, input)).rejects.toThrow("representante");
    await signConsent(dentist, patientId, { ...input, relationship: "representante" });
  });
});
