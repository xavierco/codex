/** Médicos con usuario: invitación por correo, primer ingreso, roles Admin y Asistencial y firma a su nombre. */
import { darClaveTemporal } from "@/lib/email-reset";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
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

import ManianaPage from "@/app/(app)/manana/page";
import PatientPage from "@/app/(app)/pacientes/[id]/page";
import AgendaPage from "@/app/(app)/page";
import { activarCuenta, addAssistant, createSession, CrearClave, deactivateUser, login, setupClinic, userBySession, VENCIDA } from "@/lib/accounts";
import { createAppointment } from "@/lib/appointments";
import { chargesWhere, createCharge } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { DEMO_MEDICOS, seedDemo } from "@/lib/demo";
import { addDoctor, cuentas, darAcceso, firmado, medicos, setDoctorActive, updateDoctor } from "@/lib/doctors";
import { addVisit, patientHistory } from "@/lib/history";
import { runMigrations } from "@/lib/migrate";
import { createPatient } from "@/lib/patients";
import { abrirRevision, cerrar, guardar, revisiones } from "@/lib/perio-db";
import { createReferral, referrals } from "@/lib/referrals";
import { guiaDe } from "@/lib/support/kb";
import { addDays, dateKey } from "@/lib/time";

let dueno: User, asistente: User, ajeno: User;
let carpeta = "", buzon = "", paciente = "";
const nota = { reason: "Control", findings: "Sano", diagnosis: "", treatment: "", indications: "", next_step: "" };
const base = { specialty: "Ortodoncia", access: "asistencial" };

type Correo = { to: string[]; subject: string; text: string; html: string };
const correos = async (): Promise<Correo[]> => (await readFile(buzon, "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const ultimo = async () => (await correos()).at(-1)!;
const claveDe = (c: Correo) => /Tu clave temporal es: (\S+)/.exec(c.text)![1];
const estado = async (id: string) => (await cuentas(dueno)).get(id)!.estado;
const idDe = async (username: string) => (await sql<{ id: string }>("select id from users where username=$1", [username]))[0].id;
const entrar = async (username: string) => (await userBySession(await createSession(await idDe(username))))!;
async function texto(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  carpeta = await mkdtemp(path.join(tmpdir(), "acceso-"));
  buzon = path.join(carpeta, "buzon.jsonl");
  await writeFile(buzon, "");
  process.env.RESET_EMAIL_ENABLED = "true";
  process.env.RESET_EMAIL_OUTBOX = buzon;
  const id = await setupClinic("Consultorio Sonrisa", "", { fullName: "Dra. Dueña", username: "duena", password: "clave-larga-1" });
  dueno = (await userBySession(await createSession(id)))!;
  await addAssistant(dueno, { fullName: "Ana Asistente", username: "ana", password: "clave-larga-2" });
  asistente = await entrar("ana");
  await sql("insert into clinics (id, name) values ('cli_ajena','Ajeno')");
  await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('usr_ajeno','cli_ajena','ajeno','Dr. Ajeno','x','odontologo')");
  ajeno = { ...dueno, id: "usr_ajeno", clinicId: "cli_ajena", fullName: "Dr. Ajeno" };
  paciente = await createPatient(dueno, { full_name: "Paciente Uno" });
}, 60_000);

afterAll(async () => {
  await closeDb();
  await rm(carpeta, { recursive: true, force: true });
});

let doc = "", admin = "";

describe("alta", () => {
  it("con usuario exige correo; Admin exige confirmación; sin usuario queda solo en la lista", async () => {
    await expect(addDoctor(dueno, { ...base, name: "Dr. Sin Correo", username: "sinc" })).rejects.toThrow("Escriba el correo");
    await expect(addDoctor(dueno, { ...base, name: "Dr. Mal Correo", username: "malc", email: "nada" })).rejects.toThrow();
    await expect(addDoctor(dueno, { ...base, access: "", name: "Dr. Sin Rol" })).rejects.toThrow("Elija el rol");
    await expect(addDoctor(dueno, { ...base, access: "admin", name: "Dr. Sin Confirmar" })).rejects.toThrow("podrá ver los ingresos");
    await expect(addDoctor(dueno, { ...base, name: "Dr. Repetido", username: "ana", email: "r@ejemplo.test" })).rejects.toThrow("ya existe");
    await expect(addDoctor(asistente, { ...base, name: "Dr. Colado" })).rejects.toThrow("Solo el odontólogo");
    expect(await medicos(dueno)).toHaveLength(1);
    const { id } = await addDoctor(dueno, { ...base, name: "Dr. En Lista" });
    expect(await estado(id)).toBe("Sin acceso");
    expect(await correos()).toHaveLength(0);
  });

  it("manda usuario y clave temporal; en la base solo su huella y el correo sin confirmar", async () => {
    const r = await addDoctor(dueno, { ...base, name: "Dra. Clínica", username: "Clinica", email: "Clinica@Ejemplo.test" });
    doc = r.id;
    expect(r).toMatchObject({ invitado: true, aviso: "" });
    const c = await ultimo();
    expect([c.to, c.subject]).toEqual([["clinica@ejemplo.test"], "Su acceso a Citadent en Consultorio Sonrisa"]);
    expect(c.text).toContain("Tu usuario es: clinica");
    expect(c.text).toContain("Dra. Dueña te invitó");
    expect(c.text).toContain("Si no esperabas este correo");
    expect(c.text + c.html).not.toMatch(/href=|https?:\/\//);
    const clave = claveDe(c);
    const [u] = await sql<{ password_hash: string; email: string | null; role: string; horas: number }>(
      "select password_hash, email, role, extract(epoch from invite_expires_at - now())::float / 3600 as horas from users where username='clinica'");
    expect([u.email, u.role, Math.round(u.horas)]).toEqual([null, "asistencial", 48]);
    expect(u.password_hash).not.toContain(clave.replace("-", ""));
    expect(JSON.stringify(await sql("select * from audit_log"))).not.toContain(clave.replace("-", ""));
    expect(await estado(doc)).toBe("Invitación enviada");
  });

  it("la clave temporal no abre sesión: obliga a crear la contraseña, con tope de intentos", async () => {
    const clave = claveDe(await ultimo());
    const antes = (await sql("select 1 from sessions where user_id=$1", [await idDe("clinica")])).length;
    await expect(login("clinica", clave)).rejects.toBeInstanceOf(CrearClave);
    await expect(login("clinica", "otra-cosa")).rejects.toThrow("incorrectos");
    expect((await sql("select 1 from sessions where user_id=$1", [await idDe("clinica")])).length).toBe(antes);
    await expect(activarCuenta("clinica", clave, clave)).rejects.toThrow("no puede ser la clave temporal");
    await expect(activarCuenta("clinica", clave, "corta")).rejects.toThrow("8 caracteres");
    await expect(activarCuenta("clinica", "XXXX-XXXX", "mi-clave-propia")).rejects.toThrow("incorrectos");
    // Minúsculas y sin guion también valen. Un solo uso.
    const token = await activarCuenta("Clinica", clave.toLowerCase().replace("-", ""), "mi-clave-propia");
    const u = (await userBySession(token))!;
    expect([u.role, u.fullName, !!u.doctorId]).toEqual(["asistencial", "Dra. Clínica", true]);
    expect((await sql<{ email: string }>("select email from users where id=$1", [u.id]))[0].email).toBe("clinica@ejemplo.test");
    expect(await estado(doc)).toBe("Activo");
    await expect(activarCuenta("clinica", clave, "otra-clave-mas")).rejects.toThrow("incorrectos");
    await expect(login("clinica", clave)).rejects.toThrow("incorrectos");
    await login("clinica", "mi-clave-propia");
    for (let i = 0; i < 5; i++) await expect(login("nadie", "x-clave-x")).rejects.toThrow("incorrectos");
    await expect(login("nadie", "x-clave-x")).rejects.toThrow("Demasiados");
  });

  it("ya dentro, el admin no puede cambiar su correo, su nombre ni mandarle otra clave", async () => {
    await expect(darAcceso(dueno, doc, { email: "otro@ejemplo.test" })).rejects.toThrow("Ya entró");
    await expect(updateDoctor(dueno, doc, { ...base, name: "Otro Nombre" })).rejects.toThrow("su nombre no se cambia");
  });

  it("vencida no sirve; reenviar anula la anterior y permite corregir el correo", async () => {
    const { id } = await addDoctor(dueno, { ...base, access: "admin", confirma: true, name: "Dr. Jefe", username: "jefe", email: "mal@ejemplo.test" });
    admin = id;
    const vieja = claveDe(await ultimo());
    await sql("update users set invite_expires_at = now() - interval '1 minute' where username='jefe'");
    expect(await estado(admin)).toBe("Venció");
    await expect(login("jefe", vieja)).rejects.toThrow(VENCIDA);
    await expect(activarCuenta("jefe", vieja, "clave-del-jefe")).rejects.toThrow(VENCIDA);
    expect(await darAcceso(dueno, admin, { email: "jefe@ejemplo.test" })).toBe("");
    const nueva = await ultimo();
    expect(nueva.to).toEqual(["jefe@ejemplo.test"]);
    expect(await estado(admin)).toBe("Invitación enviada");
    await expect(activarCuenta("jefe", vieja, "clave-del-jefe")).rejects.toThrow("incorrectos");
    await activarCuenta("jefe", claveDe(nueva), "clave-del-jefe");
    expect((await sql<{ email: string }>("select email from users where username='jefe'"))[0].email).toBe("jefe@ejemplo.test");
  });

  it("si el correo falla lo dice y no la da por enviada; sin correo configurado la crea y lo avisa", async () => {
    delete process.env.RESET_EMAIL_OUTBOX;
    process.env.RESEND_API_KEY = "clave-de-mentira";
    const red = vi.fn(async () => new Response("no", { status: 422 }));
    vi.stubGlobal("fetch", red);
    const callado = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await addDoctor(dueno, { ...base, name: "Dr. Rebota", username: "rebota", email: "rebota@ejemplo.test" });
    expect(red).toHaveBeenCalled();
    expect(r.invitado).toBe(false);
    expect(r.aviso).toContain("No se pudo enviar");
    expect(await estado(r.id)).toBe("No se envió");
    vi.unstubAllGlobals();
    callado.mockRestore();
    delete process.env.RESEND_API_KEY;
    expect((await addDoctor(dueno, { ...base, name: "Dr. Sin Envío", username: "sine", email: "s@ejemplo.test" })).aviso).toContain("no está configurado");
    expect((await medicos(dueno)).some((m) => m.nombre === "Dr. Sin Envío")).toBe(true); // queda creado: se le puede dar una temporal
    process.env.RESET_EMAIL_OUTBOX = buzon;
    // El tope de correos por dirección de siempre.
    let aviso = "";
    for (let i = 0; i < 6 && !aviso; i++) aviso = await darAcceso(dueno, r.id, {});
    expect(aviso).toContain("tope");
  });
});

describe("cada perfil", () => {
  it("lo que firma el médico con cuenta va a su nombre, aunque se mande otro", async () => {
    const u = await entrar("clinica");
    const otro = (await medicos(dueno)).find((m) => m.nombre === "Dr. Jefe")!.id;
    const visita = await addVisit(u, paciente, nota, null, otro);
    const h = await patientHistory(u, paciente);
    const v = h.visits.find((x) => x.id === visita)!;
    expect([v.author_name, v.doctor_id, firmado(await medicos(u), v.doctor_id, v.doctor_name, v.doctor_specialty, new Date()), h.intact]).toEqual(["Dra. Clínica", u.doctorId, "Dra. Clínica (Ortodoncia)", true]);
    const rev = await abrirRevision(u, paciente);
    const g = await guardar(u, paciente, rev, [["36.v.0.pd", 3]]);
    await cerrar(u, paciente, rev, g.version, otro);
    expect((await revisiones(u, paciente))[0]).toMatchObject({ firmante: "Dra. Clínica", medico: u.doctorId, intacta: true });
    const rem = await createReferral(u, paciente, { from: otro, to: "", reason: "Cirugía" });
    expect((await referrals(u, paciente)).find((r) => r.id === rem)!.from_doctor_id).toBe(u.doctorId);
  });

  it("Asistencial: ni montos ni administración, en el servidor y en la pantalla; su agenda abre en él", async () => {
    const u = await entrar("clinica");
    const dia = addDays(dateKey(), 3);
    await createAppointment(dueno, { patientId: paciente }, { date: dia, time: "09:00", minutes: 30, reason: "Mía", doctorId: u.doctorId! });
    await createAppointment(dueno, { patientId: paciente }, { date: dia, time: "11:00", minutes: 30, reason: "Ajena", doctorId: "", otraEseDia: dia });
    await createCharge(dueno, { patientId: paciente, rate: "500", items: [{ name: "Endodoncia", usd: "180" }] });
    await expect(chargesWhere(u, "true", [])).rejects.toThrow("Solo el odontólogo");
    expect(() => createCharge(u, { patientId: paciente, rate: "500", items: [{ name: "x", usd: "1" }] })).toThrow("Solo el odontólogo");
    await expect(addDoctor(u, { ...base, name: "Dr. Colado" })).rejects.toThrow("Solo el odontólogo");
    sesion.token = await createSession(u.id);
    const ficha = await texto(await PatientPage({ params: Promise.resolve({ id: paciente }) }));
    const agenda = await texto(await AgendaPage({ searchParams: Promise.resolve({ dia }) }));
    const manana = await texto(await ManianaPage({ searchParams: Promise.resolve({ dia }) }));
    expect(ficha).toContain("Nueva evolución");
    for (const pantalla of [ficha, agenda, manana]) expect(pantalla).not.toMatch(/USD|Cobrar|href="\/caja|por pagar|Papeleo/);
    expect(agenda).toContain("Mía");
    expect(agenda).not.toContain("Ajena");
    expect(await texto(await AgendaPage({ searchParams: Promise.resolve({ dia, medico: "todos" }) }))).toContain("Ajena");
    // La asistente sigue viendo saldos.
    sesion.token = await createSession(asistente.id);
    expect(await texto(await PatientPage({ params: Promise.resolve({ id: paciente }) }))).toContain("por pagar");
    const guia = JSON.stringify(guiaDe("asistencial"));
    expect(guia).not.toContain("Cobros del último mes");
    expect(guia).toContain("no está en su acceso Asistencial");
  });

  it("cambiar el rol o desactivar cierra sus sesiones al instante; todo queda auditado", async () => {
    const token = await createSession(await idDe("clinica"));
    await expect(updateDoctor(dueno, doc, { ...base, access: "admin", name: "Dra. Clínica" })).rejects.toThrow("podrá ver los ingresos");
    await updateDoctor(dueno, doc, { ...base, access: "admin", confirma: true, name: "Dra. Clínica" });
    expect(await userBySession(token)).toBeNull();
    const otra = await createSession(await idDe("clinica"));
    expect((await userBySession(otra))!.role).toBe("admin");
    await setDoctorActive(dueno, doc, false);
    expect(await userBySession(otra)).toBeNull();
    await expect(login("clinica", "mi-clave-propia")).rejects.toThrow("incorrectos");
    await setDoctorActive(dueno, doc, true);
    await login("clinica", "mi-clave-propia");
    const acciones = (await sql<{ action: string }>("select action from audit_log")).map((a) => a.action);
    for (const a of ["medico_agregado", "usuario_creado", "invitacion_enviada", "correo_de_invitacion_corregido", "cuenta_activada", "rol_cambiado", "medico_desactivado", "medico_activado"]) expect(acciones).toContain(a);
  });

  it("un Admin administra, pero nadie toca al dueño; otro consultorio no toca a estos médicos", async () => {
    const jefe = await entrar("jefe");
    await addDoctor(jefe, { ...base, name: "Dr. Del Jefe" });
    await expect(deactivateUser(jefe, dueno.id)).rejects.toThrow("no encontrado");
    await expect(darClaveTemporal(jefe, dueno.id)).rejects.toThrow("Al dueño");
    await expect(updateDoctor(jefe, dueno.id, { ...base, name: "Dueña" })).rejects.toThrow("no encontrado");
    await setDoctorActive(jefe, admin, false); // puede salirse él; el dueño siempre queda
    expect((await sql<{ n: number }>("select count(*)::int as n from users where clinic_id=$1 and active and role in ('odontologo','admin')", [dueno.clinicId]))[0].n).toBeGreaterThanOrEqual(1);
    await expect(updateDoctor(ajeno, doc, { ...base, name: "Robado" })).rejects.toThrow("no encontrado");
    await expect(setDoctorActive(ajeno, doc, false)).rejects.toThrow("no encontrado");
    await expect(darAcceso(ajeno, doc, { email: "ladron@ejemplo.test" })).rejects.toThrow("no encontrado");
    expect((await cuentas(ajeno)).size).toBe(0);
  });
});

describe("demo", () => {
  it("añade un médico Admin y uno Asistencial con usuario, también sobre una demo ya sembrada, una sola vez", async () => {
    const db = await PGlite.create();
    const q = async <T>(t: string, v: unknown[] = []) => (await db.query<T>(t, v)).rows;
    await runMigrations(async (s) => void (await db.exec(s)), q, path.resolve("migrations"));
    const tx = <R>(fn: (x: typeof q) => Promise<R>) => db.transaction(async (t) => fn(async <T>(s: string, v: unknown[] = []) => (await t.query<T>(s, v)).rows)) as Promise<R>;
    await seedDemo(q, tx);
    await seedDemo(q, tx);
    expect(await q("select u.username, u.role, d.access, u.invite_expires_at from doctors d join users u on u.id=d.user_id order by u.username"))
      .toEqual(DEMO_MEDICOS.map((m) => ({ username: m.username, role: m.access, access: m.access, invite_expires_at: null })).sort((a, b) => a.username.localeCompare(b.username)));
    expect((await q<{ n: number }>("select count(*)::int as n from appointments where doctor_id is not null"))[0].n).toBe(2);
    await db.close();
  });
});
