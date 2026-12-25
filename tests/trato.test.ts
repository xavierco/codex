/** Trato aparte del nombre; el dueño y los Admin cambian el suyo, y lo ya firmado conserva el de entonces. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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

import SettingsPage from "@/app/(app)/ajustes/page";
import { addAssistant, createSession, setupClinic, userBySession } from "@/lib/accounts";
import { createCharge, getCharge } from "@/lib/billing";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { DEMO_DUENO, DEMO_LOGIN, seedDemo } from "@/lib/demo";
import { addDoctor, cambiarMiNombre, firmado, medicos, updateDoctor } from "@/lib/doctors";
import { addAddendum, addVisit, patientHistory } from "@/lib/history";
import { createPatient } from "@/lib/patients";
import { abrirRevision, anotar, cerrar, guardar, notas, revisiones } from "@/lib/perio-db";
import { createReferral, referrals } from "@/lib/referrals";
import { conTrato, separarTrato } from "@/lib/trato";
import { dateKey } from "@/lib/time";

let dueno: User, asistente: User, paciente = "", carpeta = "";
const nota = { reason: "Control", findings: "Sano", diagnosis: "", treatment: "", indications: "", next_step: "" };
const cobro = () => createCharge(dueno, { patientId: paciente, date: dateKey(), rate: "100", items: [{ name: "Limpieza", usd: "10" }] });
const entrar = async (id: string) => (await userBySession(await createSession(id)))!;
async function texto(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  carpeta = await mkdtemp(path.join(tmpdir(), "trato-"));
  await writeFile(path.join(carpeta, "buzon.jsonl"), "");
  process.env.RESET_EMAIL_ENABLED = "true";
  process.env.RESET_EMAIL_OUTBOX = path.join(carpeta, "buzon.jsonl");
  const id = await setupClinic("Consultorio Sonrisa", "", { fullName: conTrato("Dra.", "Marta Dueña"), username: "duena", password: "clave-larga-1" });
  dueno = await entrar(id);
  await addAssistant(dueno, { fullName: "Ana Asistente", username: "ana", password: "clave-larga-2" });
  asistente = await entrar((await sql<{ id: string }>("select id from users where username='ana'"))[0].id);
  paciente = await createPatient(dueno, { full_name: "Paciente Uno" });
});

afterAll(async () => {
  await closeDb();
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESET_EMAIL_OUTBOX;
  await rm(carpeta, { recursive: true, force: true });
});

describe("trato y nombre", () => {
  it("no se duplica ni se deduce del nombre", () => {
    expect(conTrato("Dr.", "Dr. Luis Pérez")).toBe("Dr. Luis Pérez");
    expect(conTrato("Dr.", "dr.Luis Pérez")).toBe("Dr. Luis Pérez");
    expect(conTrato("Dr.", "Dr. Doctor Luis")).toBe("Dr. Luis");
    expect(conTrato("Dra.", "Doctora  Ana Gil")).toBe("Dra. Ana Gil");
    expect(conTrato("", "Ana Gil")).toBe("Ana Gil");
    expect(conTrato("", "Dr. Luis")).toBe("Dr. Luis");
    expect(conTrato("Dr.", "Drago Ruiz")).toBe("Dr. Drago Ruiz");
    expect(conTrato("Dr.", "Al")).toBe("Al"); // corto: lo rechaza el formulario
    expect(separarTrato("Doctora Ana Gil")).toEqual({ trato: "Dra.", nombre: "Ana Gil" });
    expect(separarTrato("Andrea Dramis")).toEqual({ trato: "", nombre: "Andrea Dramis" });
  });

  it("al agregar un médico el trato va delante una sola vez", async () => {
    const { id } = await addDoctor(dueno, { title: "Dr.", name: "Dr. Pedro Sol", specialty: "Ortodoncia", access: "asistencial" });
    expect((await medicos(dueno)).find((m) => m.id === id)!.nombre).toBe("Dr. Pedro Sol");
    await expect(addDoctor(dueno, { title: "Dr.", name: "Al", specialty: "Ortodoncia", access: "asistencial" })).rejects.toThrow("Escriba el nombre");
  });

  it("el dueño cambia trato, nombre y especialidad: lo firmado no cambia, lo nuevo sí", async () => {
    const otro = (await medicos(dueno))[1].id;
    await addVisit(dueno, paciente, nota);
    const visita = (await patientHistory(dueno, paciente)).visits[0];
    await addAddendum(dueno, visita.id, "Aclaración");
    const cargo = await cobro();
    await createReferral(dueno, paciente, { from: "", to: otro, reason: "Valorar" });
    const examen = await abrirRevision(dueno, paciente);
    const { version } = await guardar(dueno, paciente, examen, [["11.v.0.pd", 3]]);
    await cerrar(dueno, paciente, examen, version);
    await anotar(dueno, paciente, examen, "Nota del periodontograma");

    await cambiarMiNombre(dueno, { title: "", name: "Marta Salas", specialty: "Endodoncia" });
    dueno = await entrar(dueno.id);
    expect(dueno.fullName).toBe("Marta Salas");
    const todos = await medicos(dueno);
    expect(todos[0]).toMatchObject({ nombre: "Marta Salas", especialidad: "Endodoncia" });

    const historia = await patientHistory(dueno, paciente);
    expect(historia.intact).toBe(true);
    expect(historia.visits[0]).toMatchObject({ author_name: "Dra. Marta Dueña", doctor_name: "Dra. Marta Dueña", doctor_specialty: "" });
    expect(historia.addenda[0].author_name).toBe("Dra. Marta Dueña");
    const c = (await getCharge(dueno, cargo))!;
    expect(firmado(todos, c.doctor_id, c.doctor_name, c.doctor_specialty, c.created_at)).toBe("Dra. Marta Dueña");
    expect((await referrals(dueno, paciente))[0].from_name).toBe("Dra. Marta Dueña");
    const [rev] = await revisiones(dueno, paciente);
    expect(rev).toMatchObject({ autor: "Dra. Marta Dueña", firmante: "Dra. Marta Dueña", medicoNombre: "Dra. Marta Dueña", intacta: true });
    expect((await notas(dueno, rev.id))[0].autor).toBe("Dra. Marta Dueña");
    // Registros de antes de guardar el nombre: el de su fecha, sin la especialidad que se puso después.
    expect(firmado(todos, null, null, null, new Date(c.created_at))).toBe("Dra. Marta Dueña");
    expect(firmado(todos, null, null, null, new Date())).toBe("Marta Salas (Endodoncia)");

    // Lo nuevo sale con el nombre nuevo, también cuando atiende el dueño (sin doctor_id).
    const nuevo = (await getCharge(dueno, await cobro()))!;
    expect(nuevo).toMatchObject({ doctor_id: null, doctor_name: "Marta Salas", doctor_specialty: "Endodoncia" });
    expect((await sql<{ detail: string }>("select detail from audit_log where action='nombre_cambiado'"))[0].detail).toBe("Dra. Marta Dueña ·  → Marta Salas · Endodoncia");
  });

  it("un Admin cambia el suyo (no la especialidad); asistente y asistencial no", async () => {
    const { id } = await addDoctor(dueno, { title: "Dra.", name: "Rosa Mar", specialty: "Ortodoncia", access: "admin", confirma: true, username: "rosa", email: "rosa@ejemplo.test" });
    const userId = (await sql<{ id: string }>("select id from users where username='rosa'"))[0].id;
    await sql("update users set invite_expires_at=null where id=$1", [userId]);
    const rosa = await entrar(userId);
    await cambiarMiNombre(rosa, { title: "Dra.", name: "Rosa del Mar", specialty: "Periodoncia" });
    expect((await medicos(dueno)).find((m) => m.id === id)).toMatchObject({ nombre: "Dra. Rosa del Mar", especialidad: "Ortodoncia" });
    expect((await entrar(userId)).fullName).toBe("Dra. Rosa del Mar");
    // Ya entró: otro no le cambia el nombre, pero sí el trato, la especialidad o el rol.
    await expect(updateDoctor(dueno, id, { title: "Dra.", name: "Otra Persona", specialty: "Ortodoncia", access: "admin" })).rejects.toThrow("Ya entró");
    await updateDoctor(dueno, id, { title: "", name: "Rosa del Mar", specialty: "Periodoncia", access: "admin" });
    expect((await medicos(dueno)).find((m) => m.id === id)).toMatchObject({ nombre: "Rosa del Mar", especialidad: "Periodoncia" });
    expect(() => cambiarMiNombre(asistente, { title: "", name: "Otra Persona" })).toThrow("Solo el odontólogo");
    expect(() => cambiarMiNombre({ ...rosa, role: "asistencial" }, { title: "", name: "Otra Persona" })).toThrow("Solo el odontólogo");
    expect(() => cambiarMiNombre(dueno, { title: "Dr.", name: "Al" })).toThrow("Escriba su nombre");
  });

  it("Ajustes ofrece el cambio al dueño con el trato aparte, y no a la asistente", async () => {
    await cambiarMiNombre(dueno, { title: "Dra.", name: "Marta Salas" });
    sesion.token = await createSession(dueno.id);
    const html = await texto(await SettingsPage());
    expect(html).toContain("Mi trato y nombre");
    expect(html).toMatch(/<option selected="">Dra\.<\/option>/);
    expect(html).toContain('value="Marta Salas"');
    expect(html).toContain("Sin especialidad");
    sesion.token = await createSession(asistente.id);
    expect(await texto(await SettingsPage())).not.toContain("Mi trato y nombre");
  });
});

describe("demo", () => {
  const transaccion = <R>(fn: (q: typeof sql) => Promise<R>) => fn(sql);
  const nombre = async () => (await sql<{ full_name: string }>("select full_name from users where username=$1", [DEMO_LOGIN.username]))[0].full_name;

  it("renombra al dueño de ejemplo de una base ya sembrada, solo si conserva ese nombre", async () => {
    await sql("insert into clinics (id, name) values ('cli_demo','Demo')");
    await sql("insert into users (id, clinic_id, username, full_name, password_hash, role) values ('usr_demo','cli_demo',$1,'Odontólogo de Prueba','x','odontologo')", [DEMO_LOGIN.username]);
    await seedDemo(sql, transaccion);
    expect(await nombre()).toBe(DEMO_DUENO);
    expect(DEMO_DUENO).toBe("Dr. Andrés Dueño (ficticio)");
    await sql("update users set full_name='Dr. Otro Nombre' where id='usr_demo'");
    await seedDemo(sql, transaccion);
    expect(await nombre()).toBe("Dr. Otro Nombre");
  });
});
