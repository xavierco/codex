import { mkdtemp, mkdir, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
const ia = vi.hoisted(() => ({ sistema: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); },
  notFound: () => { throw new Error("NO EXISTE"); },
  usePathname: () => "/", useRouter: () => ({}),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    static APIError = class extends Error {};
    messages = {
      create: async (p: { system: { text: string }[] }) => {
        ia.sistema = p.system[0].text;
        return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ entrada: "Vale.", pasos: [], pregunta: "", escalar: false }) }] };
      },
    };
  },
}));

import CashPage from "@/app/(app)/caja/page";
import { addAssistant, createSession, setupClinic, userBySession } from "@/lib/accounts";
import { appointmentById, appointmentsOn, changeStatus, createAppointment, cruces, reschedule } from "@/lib/appointments";
import { deriveKey, newSalt, restoreBackup, writeBackup } from "@/lib/backup-format";
import { createCharge, getCharge } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addDoctor, atendio, type DoctorInput, elegibles, firmado, medicos, setDoctorActive, updateDoctor } from "@/lib/doctors";
import { addVisit, patientHistory } from "@/lib/history";
import { migrationNames, runMigrations } from "@/lib/migrate";
import { createPatient } from "@/lib/patients";
import { abrirRevision, cerrar, guardar, revisiones } from "@/lib/perio-db";
import { cancelReferral, createReferral, referrals } from "@/lib/referrals";
import { daySchedule } from "@/lib/schedule";
import { preguntarIA } from "@/lib/support/ai";
import { guiaDe } from "@/lib/support/kb";
import { addDays, dateKey } from "@/lib/time";

let dueno: User, asistente: User, ajeno: User;
let paciente = "";
let cobro = "";
const tokens = { dueno: "", asistente: "" };
const dia = addDays(dateKey(), 10);
// Aquí se agenda a propósito al mismo paciente varias veces en el día: ya va confirmado (lo prueba cita-doble.test.ts).
const cita = (time: string, doctorId?: string) => ({ date: dia, time, minutes: 45, reason: "Control", doctorId, otraEseDia: dia });
const nota = { reason: "Control", findings: "Sano", diagnosis: "", treatment: "", indications: "", next_step: "" };
const lineas = [{ name: "Consulta", usd: "30" }];

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  const id = await setupClinic("Consultorio Médicos", "", { fullName: "Dra. Dueña", username: "duena", password: "clave-larga-1" });
  tokens.dueno = await createSession(id);
  dueno = (await userBySession(tokens.dueno))!;
  await addAssistant(dueno, { fullName: "Ana Asistente", username: "ana", password: "clave-larga-2" });
  const [a] = await sql<{ id: string }>("select id from users where username='ana'");
  tokens.asistente = await createSession(a.id);
  asistente = (await userBySession(tokens.asistente))!;
  await sql("insert into clinics (id, name) values ('cli_ajena','Ajeno')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('usr_ajeno','cli_ajena','ajeno','Dr. Ajeno','x','odontologo')");
  ajeno = { ...dueno, id: "usr_ajeno", clinicId: "cli_ajena", fullName: "Dr. Ajeno" };
  paciente = await createPatient(dueno, { full_name: "Paciente Uno" });
  // Lo que existe antes de tener lista de médicos.
  await createAppointment(dueno, { patientId: paciente }, cita("08:00"));
  await addVisit(dueno, paciente, nota);
  cobro = await createCharge(dueno, { patientId: paciente, rate: "500", items: lineas });
}, 60_000);

afterAll(async () => {
  await closeDb();
});

let orto = "", endo = "";
const alta = async (quien: User, datos: Omit<DoctorInput, "access">) => (await addDoctor(quien, { ...datos, access: "asistencial" })).id;

describe("con un solo médico", () => {
  it("no se pregunta ni se muestra nada", async () => {
    const todos = await medicos(dueno);
    expect(todos).toHaveLength(1);
    expect(elegibles(todos)).toEqual([]);
    expect(atendio(todos, null)).toBeNull();
  });
});

describe("la lista de médicos", () => {
  it("la maneja el dueño; la asistente no", async () => {
    await expect(alta(asistente, { name: "Dr. Colado", specialty: "Ortodoncia" })).rejects.toThrow("Solo el odontólogo");
    await expect(alta(dueno, { name: "Dr. X", specialty: "Magia" })).rejects.toThrow("especialidad");
    await expect(alta(dueno, { name: "Dr. Raro", specialty: "Otra", other: " " })).rejects.toThrow("especialidad");
    orto = await alta(dueno, { name: "Dr. Orto", specialty: "Ortodoncia" });
    // La base de prueba anota la hora al milisegundo: dos altas seguidas pueden empatar y el desempate es por id.
    await sql("update doctors set created_at = created_at - interval '1 second' where id=$1", [orto]);
    endo = await alta(dueno, { name: "Dra. Endo", specialty: "Otra", other: "Estética" });
    await updateDoctor(dueno, endo, { name: "Dra. Endo", specialty: "Endodoncia", access: "asistencial" });
    expect((await medicos(dueno)).map((m) => [m.nombre, m.especialidad])).toEqual([["Dra. Dueña", ""], ["Dr. Orto", "Ortodoncia"], ["Dra. Endo", "Endodoncia"]]);
    expect(await medicos(ajeno)).toHaveLength(1);
    await expect(updateDoctor(ajeno, orto, { name: "Cambiado", specialty: "Ortodoncia", access: "asistencial" })).rejects.toThrow("no encontrado");
    await expect(setDoctorActive(ajeno, orto, false)).rejects.toThrow("no encontrado");
    // No son usuarios.
    expect(await sql("select 1 from users where clinic_id=$1", [dueno.clinicId])).toHaveLength(2);
  });

  it("lo anterior queda a nombre del dueño y la historia sigue íntegra", async () => {
    const todos = await medicos(dueno);
    const h = await patientHistory(dueno, paciente);
    expect(h.intact).toBe(true);
    expect(atendio(todos, h.visits[0].doctor_id)).toBe("Dra. Dueña");
    expect(atendio(todos, (await getCharge(dueno, cobro))!.doctor_id)).toBe("Dra. Dueña");
  });
});

describe("agenda por médico", () => {
  let deOrto = "";
  it("a la misma hora atienden dos médicos, pero uno no tiene dos pacientes", async () => {
    deOrto = await createAppointment(asistente, { patientId: paciente }, cita("08:00", orto));
    await expect(createAppointment(asistente, { patientId: paciente }, cita("08:15", orto))).rejects.toThrow("Choca");
    await expect(createAppointment(asistente, { patientId: paciente }, cita("08:15", ""))).rejects.toThrow("Choca");
    expect((await daySchedule(dueno, dia, 45, new Date(), undefined, endo)).busy).toEqual([]);
    expect((await daySchedule(dueno, dia, 45, new Date(), undefined, orto)).free).not.toContain("08:00");
  });

  it("un médico de otro consultorio o inexistente no vale", async () => {
    await expect(createAppointment(dueno, { patientId: paciente }, cita("15:00", "med_inventado"))).rejects.toThrow("no está en la lista");
    const otro = await alta(ajeno, { name: "Dr. De Otro", specialty: "Periodoncia" });
    await expect(createAppointment(dueno, { patientId: paciente }, cita("15:00", otro))).rejects.toThrow("no está en la lista");
  });

  it("reprogramar conserva el médico salvo que se cambie", async () => {
    const nueva = await reschedule(dueno, deOrto, cita("09:00"));
    expect((await appointmentById(dueno, nueva))!.doctor_id).toBe(orto);
    deOrto = await reschedule(dueno, nueva, cita("09:00", endo));
    expect((await appointmentById(dueno, deOrto))!.doctor_id).toBe(endo);
  });
});

describe("atendido por: firma quien escribe", () => {
  it("evolución: autor el usuario, médico aparte, y la huella cubre ambos", async () => {
    const id = await addVisit(dueno, paciente, nota, null, orto);
    const h = await patientHistory(dueno, paciente);
    const v = h.visits.find((x) => x.id === id)!;
    expect([v.author_name, v.doctor_id, h.intact]).toEqual(["Dra. Dueña", orto, true]);
    const [{ actor }] = await sql<{ actor: string }>("select user_id as actor from audit_log where entity_id=$1", [id]);
    expect(actor).toBe(dueno.id);
    await sql("alter table visits disable trigger visits_frozen");
    await sql("update visits set doctor_id=$2 where id=$1", [id, endo]);
    expect((await patientHistory(dueno, paciente)).intact).toBe(false);
    await sql("update visits set doctor_id=$2 where id=$1", [id, orto]);
    await sql("alter table visits enable trigger visits_frozen");
    expect(() => addVisit(asistente, paciente, nota, null, orto)).toThrow("Solo el odontólogo");
  });

  it("la evolución de una cita toma su médico si no se dice otro", async () => {
    const deCita = await createAppointment(dueno, { patientId: paciente }, cita("10:00", orto));
    const id = await addVisit(dueno, paciente, nota, deCita);
    expect((await patientHistory(dueno, paciente)).visits.find((x) => x.id === id)!.doctor_id).toBe(orto);
  });

  it("cobro: la asistente elige quién atendió", async () => {
    const id = await createCharge(asistente, { patientId: paciente, rate: "500", items: lineas, doctorId: orto });
    expect((await getCharge(asistente, id))!.doctor_id).toBe(orto);
    await expect(createCharge(asistente, { patientId: paciente, rate: "500", items: lineas, doctorId: "med_no" })).rejects.toThrow("no está en la lista");
  });

  it("periodontograma: firmado por el usuario, atendido por el médico, y no se altera", async () => {
    const id = await abrirRevision(dueno, paciente);
    const g = await guardar(dueno, paciente, id, [["16.v.0.pd", 3]]);
    await cerrar(dueno, paciente, id, g.version, endo);
    const [r] = await revisiones(dueno, paciente);
    expect([r.firmante, r.medico, r.intacta]).toEqual(["Dra. Dueña", endo, true]);
    await sql("alter table perio_exams disable trigger perio_frozen");
    await sql("update perio_exams set doctor_id=$2 where id=$1", [id, orto]);
    expect((await revisiones(dueno, paciente))[0].intacta).toBe(false);
    await sql("update perio_exams set doctor_id=$2 where id=$1", [id, endo]);
    await sql("alter table perio_exams enable trigger perio_frozen");
  });
});

describe("remisiones", () => {
  const de = async (id: string) => (await referrals(dueno, paciente)).find((r) => r.id === id)!;

  it("la crea el dueño, se agenda desde ella y el estado sigue a la cita", async () => {
    expect(() => createReferral(asistente, paciente, { from: "", to: endo, reason: "Conducto" })).toThrow("Solo el odontólogo");
    expect(() => createReferral(dueno, paciente, { from: orto, to: orto, reason: "x" })).toThrow("otro médico");
    const id = await createReferral(dueno, paciente, { from: "", to: endo, reason: "Conducto en 36" });
    expect((await de(id)).status).toBe("pendiente");
    const c = await createAppointment(asistente, { patientId: paciente, referralId: id }, cita("11:00", endo));
    expect((await de(id)).status).toBe("agendada");
    await expect(createAppointment(asistente, { patientId: paciente, referralId: id }, cita("14:00", endo))).rejects.toThrow("ya no está pendiente");
    // El choque o el rechazo no dejan cita suelta.
    expect((await daySchedule(dueno, dia, 45, new Date(), undefined, endo)).busy.map((b) => b.start)).not.toContain("14:00");
    const nueva = await reschedule(asistente, c, cita("11:30"));
    expect((await de(id)).status).toBe("agendada");
    await expect(cancelReferral(dueno, id)).rejects.toThrow("pendiente");
    await changeStatus(asistente, nueva, "Cancelada");
    expect((await de(id)).status).toBe("pendiente");
    const otra = await createAppointment(asistente, { patientId: paciente, referralId: id }, cita("14:00", endo));
    await changeStatus(asistente, otra, "En sala");
    await changeStatus(asistente, otra, "Atendida");
    expect((await de(id)).status).toBe("atendida");
  });

  it("otro consultorio no la ve, no la agenda ni la anula", async () => {
    const id = await createReferral(dueno, paciente, { from: orto, to: "", reason: "Valoración" });
    expect(await referrals(ajeno)).toEqual([]);
    await expect(cancelReferral(ajeno, id)).rejects.toThrow("pendiente");
    const suyo = await createPatient(ajeno, { full_name: "Paciente Ajeno" });
    await expect(createAppointment(ajeno, { patientId: suyo, referralId: id }, cita("16:00"))).rejects.toThrow("ya no está pendiente");
    await expect(createReferral(ajeno, paciente, { from: "", to: orto, reason: "x" })).rejects.toThrow();
    await cancelReferral(dueno, id);
    expect((await de(id)).status).toBe("anulada");
  });
});

describe("desactivar un médico", () => {
  it("no borra ni cambia lo histórico, y ya no se puede elegir", async () => {
    const antes = await sql("select id, doctor_id from appointments order by id");
    await createAppointment(dueno, { patientId: paciente }, cita("15:00", orto));
    expect(await setDoctorActive(dueno, orto, false)).toBeGreaterThan(0);
    const todos = await medicos(dueno);
    expect(atendio(todos, orto)).toBe("Dr. Orto");
    expect(elegibles(todos).map((m) => m.id)).toEqual(["", endo]);
    expect(elegibles(todos, orto).map((m) => m.id)).toEqual(["", orto, endo]);
    expect((await sql("select id, doctor_id from appointments order by id")).length).toBe(antes.length + 1);
    expect((await patientHistory(dueno, paciente)).intact).toBe(true);
    await expect(createCharge(dueno, { patientId: paciente, rate: "500", items: lineas, doctorId: orto })).rejects.toThrow("inactivo");
  });

  it("si queda un solo médico, el choque vuelve a mirarse contra todas las citas", async () => {
    await setDoctorActive(dueno, endo, false);
    await expect(createAppointment(dueno, { patientId: paciente }, cita("15:00"))).rejects.toThrow("Choca");
    await setDoctorActive(dueno, endo, true);
  });
});

describe("la asistente en Caja", () => {
  const caja = async (token: string, paciente?: string) => {
    sesion.token = token;
    return renderToStaticMarkup(await CashPage({ searchParams: Promise.resolve({ paciente }) }));
  };

  it("cobra y ve quién debe, sin recibido hoy, deuda total, cobros del mes ni gastos", async () => {
    const hers = await caja(tokens.asistente);
    for (const si of ["Nuevo cobro", "Tasa BCV", "Por cobrar", "Paciente Uno", "debe USD"]) expect(hers).toContain(si);
    for (const no of ["Recibido hoy", "Cobros del último mes", "Gastos", "Por cobrar ·"]) expect(hers).not.toContain(no);
    const del = await caja(tokens.asistente, paciente);
    expect(del).toContain("Cobros de Paciente Uno");
    expect(del).toContain(`/caja/cobros/${cobro}`);
  });

  it("el dueño lo sigue viendo todo", async () => {
    const suya = await caja(tokens.dueno);
    for (const si of ["Recibido hoy", "Cobros del último mes", "Gastos y compras", "Por cobrar ·"]) expect(suya).toContain(si);
  });

  it("Haiku recibe la guía de su rol", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    await preguntarIA([{ role: "usuario", body: "¿cómo veo lo recibido?" }], { rol: "asistente" });
    expect(ia.sistema).toContain("Quien pregunta es la asistente");
    expect(ia.sistema).not.toContain("En «Caja» ves «Recibido hoy»");
    expect(ia.sistema).not.toContain("En «Caja», pulsa «Gastos y compras».");
    await preguntarIA([{ role: "usuario", body: "¿cómo veo lo recibido?" }]);
    expect(ia.sistema).toContain("En «Caja» ves «Recibido hoy»");
    expect(ia.sistema).not.toContain("Quien pregunta es la asistente");
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
    expect(guiaDe("asistente").find((e) => e.id === "gastos")!.respuesta).toContain("los ve y los registra el odontólogo");
  });
});

describe("migración y respaldo", () => {
  const consulta = (db: PGlite) => async <T>(t: string, v: unknown[] = []) => (await db.query<T>(t, v)).rows;

  it("la 021 sobre datos que ya existen no los toca; el respaldo de antes se restaura", async () => {
    const carpeta = await mkdtemp(path.join(tmpdir(), "medicos-"));
    const todas = migrationNames(path.resolve("migrations"));
    const hasta020 = path.join(carpeta, "migraciones");
    await mkdir(hasta020);
    for (const m of todas.filter((x) => x < "021")) await cp(path.resolve("migrations", m), path.join(hasta020, m));
    const db = await PGlite.create();
    await runMigrations(async (s) => void (await db.exec(s)), consulta(db), hasta020);
    await db.exec(`insert into clinics (id, name) values ('c','Viejo');
      insert into users (id, clinic_id, username, full_name, password_hash, role) values ('u','c','v','Dr. Viejo','x','odontologo');
      insert into patients (id, clinic_id, full_name, created_by) values ('p','c','Paciente Viejo','u');
      insert into appointments (id, clinic_id, patient_id, starts_at, ends_at, created_by) values ('a','c','p', now(), now() + interval '30 min','u');
      insert into charges (id, clinic_id, patient_id, on_date, items, rate, total_usd_cents, total_bs_cents, bill_name, created_by) values ('k','c','p', current_date, '[]', 1, 100, 100, 'P','u');`);
    const archivo = path.join(carpeta, "viejo.odb");
    const sal = newSalt(), llave = await deriveKey("respaldo-de-prueba", sal);
    const { TABLES } = await import("@/lib/backup-format");
    const guardadas = TABLES.splice(0, TABLES.length);
    TABLES.push(...guardadas.filter((t) => t.name !== "doctors" && t.name !== "name_history" && t.name !== "paper_voids" && t.name !== "referrals" && t.name !== "clinic_branches" && !t.name.startsWith("budget") && t.name !== "cash_closings" && t.name !== "payment_verifications" && t.name !== "fiscal_adapter_config"));
    try {
      await writeBackup(consulta(db), archivo, llave, sal);
    } finally {
      TABLES.splice(0, TABLES.length, ...guardadas);
    }
    await runMigrations(async (s) => void (await db.exec(s)), consulta(db), path.resolve("migrations"));
    expect(await consulta(db)("select reason, doctor_id from appointments")).toEqual([{ reason: "", doctor_id: null }]);
    expect(await consulta(db)("select doctor_id from charges")).toEqual([{ doctor_id: null }]);
    const nueva = await PGlite.create();
    await runMigrations(async (s) => void (await nueva.exec(s)), consulta(nueva), path.resolve("migrations"));
    await nueva.transaction(async (tx) => restoreBackup(async <T>(t: string, v: unknown[] = []) => (await tx.query<T>(t, v)).rows, archivo, llave, todas));
    expect(await consulta(nueva)("select id, doctor_id from appointments")).toEqual([{ id: "a", doctor_id: null }]);
    await db.close();
    await nueva.close();
    await rm(carpeta, { recursive: true, force: true });
  });

  it("el respaldo de ahora lleva médicos y remisiones", async () => {
    const carpeta = await mkdtemp(path.join(tmpdir(), "medicos-"));
    const archivo = path.join(carpeta, "nuevo.odb");
    const sal = newSalt(), llave = await deriveKey("respaldo-de-prueba", sal);
    await writeBackup(sql, archivo, llave, sal);
    const nueva = await PGlite.create();
    await runMigrations(async (s) => void (await nueva.exec(s)), consulta(nueva), path.resolve("migrations"));
    await nueva.transaction(async (tx) => restoreBackup(async <T>(t: string, v: unknown[] = []) => (await tx.query<T>(t, v)).rows, archivo, llave, migrationNames(path.resolve("migrations"))));
    for (const t of ["doctors", "referrals"]) {
      expect((await consulta(nueva)(`select * from ${t} order by id`)).length).toBe((await sql(`select * from ${t}`)).length);
    }
    await nueva.close();
    await rm(carpeta, { recursive: true, force: true });
  });
});

describe("renombrar no reescribe lo firmado", () => {
  it("evolución, periodontograma, cobro y remisión conservan nombre y especialidad; agenda y listas usan los actuales", async () => {
    const doc = await alta(dueno, { name: "Dra. Antes", specialty: "Periodoncia" });
    const cual = await createAppointment(dueno, { patientId: paciente }, cita("17:00", doc));
    const visita = await addVisit(dueno, paciente, nota, cual);
    const cobroDoc = await createCharge(dueno, { patientId: paciente, rate: "500", items: lineas, doctorId: doc });
    const remision = await createReferral(dueno, paciente, { from: doc, to: "", reason: "Control" });
    const rev = await abrirRevision(dueno, paciente);
    const g = await guardar(dueno, paciente, rev, [["26.v.0.pd", 4]]);
    await cerrar(dueno, paciente, rev, g.version, doc);
    await updateDoctor(dueno, doc, { name: "Dra. Después", specialty: "Endodoncia", access: "asistencial" });

    const todos = await medicos(dueno);
    const h = await patientHistory(dueno, paciente);
    const v = h.visits.find((x) => x.id === visita)!;
    const c = (await getCharge(dueno, cobroDoc))!;
    const r = (await referrals(dueno, paciente)).find((x) => x.id === remision)!;
    const p = (await revisiones(dueno, paciente)).find((x) => x.id === rev)!;
    for (const [id, nombre, especialidad] of [
      [v.doctor_id, v.doctor_name, v.doctor_specialty], [c.doctor_id, c.doctor_name, c.doctor_specialty], [p.medico, p.medicoNombre, p.medicoEspecialidad],
    ]) expect(firmado(todos, id, nombre, especialidad, new Date())).toBe("Dra. Antes (Periodoncia)");
    expect([r.from_name, r.from_specialty, r.to_name]).toEqual(["Dra. Antes", "Periodoncia", "Dra. Dueña"]);
    expect([h.intact, p.intacta]).toEqual([true, true]);
    expect(atendio(todos, (await appointmentById(dueno, cual))!.doctor_id)).toBe("Dra. Después");
    // La huella cubre el nombre guardado.
    await sql("alter table visits disable trigger visits_frozen");
    await sql("update visits set doctor_name='Otro' where id=$1", [visita]);
    expect((await patientHistory(dueno, paciente)).intact).toBe(false);
    await sql("update visits set doctor_name='Dra. Antes' where id=$1", [visita]);
    await sql("alter table visits enable trigger visits_frozen");
  });
});

describe("aviso de citas del mismo paciente que se cruzan", () => {
  const rato = (id: string, patient_id: string, desde: string, hasta: string, status: "Pendiente" | "Cancelada" = "Pendiente") => ({
    id, patient_id, status, starts_at: new Date(`2026-12-24T${desde}:00-04:00`), ends_at: new Date(`2026-12-24T${hasta}:00-04:00`),
  });
  it("marca las dos, no bloquea y no cuenta las canceladas ni las seguidas", () => {
    const marcadas = cruces([rato("a", "p1", "09:00", "09:45"), rato("b", "p1", "09:30", "10:00"), rato("c", "p2", "09:00", "09:45"), rato("d", "p1", "10:00", "10:30"), rato("e", "p2", "09:00", "09:45", "Cancelada")]);
    expect([...marcadas].map(([id, otra]) => [id, otra.id])).toEqual([["a", "b"], ["b", "a"]]);
  });
  it("se puede agendar con dos médicos a la vez y ambas salen avisadas", async () => {
    const dos = await alta(dueno, { name: "Dr. Dos", specialty: "Cirugía oral" });
    const manana = { date: addDays(dia, 1), otraEseDia: addDays(dia, 1) };
    const a = await createAppointment(dueno, { patientId: paciente }, { ...cita("18:00"), ...manana });
    const b = await createAppointment(dueno, { patientId: paciente }, { ...cita("18:00", dos), ...manana });
    expect([...cruces(await appointmentsOn(dueno, addDays(dia, 1))).keys()].sort()).toEqual([a, b].sort());
  });
});
