/** Módulo Usuarios: alta e invitación de asistentes, acciones por persona y quién puede abrirlo. */
import { darClaveTemporal } from "@/lib/email-reset";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  usePathname: () => "/usuarios", useRouter: () => ({}),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import SettingsPage from "@/app/(app)/ajustes/page";
import PatientPage from "@/app/(app)/pacientes/[id]/page";
import PaperPage from "@/app/(app)/pacientes/[id]/papel/page";
import PaperDocPage from "@/app/(app)/pacientes/[id]/papel/[doc]/page";
import { anularPapelAction, paperPageAction, subirPapelAction } from "@/app/actions";
import Nav from "@/components/Nav";
import { GET as descargar } from "@/app/api/archivos/[id]/route";
import { listAttachments, listPaperDocs, misCargas, paperPages, readAttachment, subirPapel } from "@/lib/documents";
import { createPatient } from "@/lib/patients";
import UsersPage from "@/app/(app)/usuarios/page";
import { activarCuenta, addAssistant, createSession, CrearClave, deactivateUser, listUsers, login, reactivateUser, setupClinic, userBySession } from "@/lib/accounts";
import { agregarAsistente, editarAsistente, reenviarAsistente } from "@/lib/asistentes";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { addDoctor, setDoctorActive } from "@/lib/doctors";

let dueno: User, carpeta = "", buzon = "";
const idDe = async (username: string) => (await sql<{ id: string }>("select id from users where username=$1", [username]))[0].id;
const entrar = async (username: string) => (await userBySession(await createSession(await idDe(username))))!;
const correos = async () => (await readFile(buzon, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const clave = async () => /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec((await correos()).at(-1).text)![0];
async function texto(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}
const pagina = async (q: { ver?: string; agregar?: string } = {}) => texto(await UsersPage({ searchParams: Promise.resolve(q) }));

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  carpeta = await mkdtemp(path.join(tmpdir(), "usuarios-"));
  buzon = path.join(carpeta, "buzon.jsonl");
  await writeFile(buzon, "");
  process.env.RESET_EMAIL_ENABLED = "true";
  process.env.RESET_EMAIL_OUTBOX = buzon;
  const id = await setupClinic("Consultorio Sonrisa", "", { fullName: "Dra. Marta Dueña", username: "duena", password: "clave-larga-1" });
  dueno = (await userBySession(await createSession(id)))!;
});

afterAll(async () => {
  await closeDb();
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESET_EMAIL_OUTBOX;
  await rm(carpeta, { recursive: true, force: true });
});

describe("asistentes", () => {
  it("una cuenta de antes con contraseña inicial la sigue cambiando en el primer ingreso", async () => {
    await addAssistant(dueno, { fullName: "Ana Asistente", username: "ana", password: "inicial-123" });
    await expect(login("ana", "otra-cosa-1")).rejects.toThrow("incorrectos");
    await expect(login("ana", "inicial-123")).rejects.toThrow(CrearClave);
    await expect(activarCuenta("ana", "inicial-123", "inicial-123")).rejects.toThrow();
    await expect(activarCuenta("ana", "no-es-esta", "la-mia-nueva-1")).rejects.toThrow("incorrectos");
    expect(await userBySession(await activarCuenta("ana", "inicial-123", "la-mia-nueva-1"))).toMatchObject({ role: "asistente" });
    expect(await userBySession(await login("ana", "la-mia-nueva-1"))).toBeTruthy();
    await expect(activarCuenta("ana", "la-mia-nueva-1", "otra-nueva-12")).rejects.toThrow("incorrectos");
  });

  it("las que ya existían entran como siempre", async () => {
    await addAssistant(dueno, { fullName: "Vieja Asistente", username: "vieja", password: "clave-vieja-1" });
    await sql("update users set must_change=false where username='vieja'"); // como quedan tras la migración
    expect(await userBySession(await login("vieja", "clave-vieja-1"))).toBeTruthy();
  });

  it("alta: la misma invitación que los médicos, con correo y teléfono guardados desde el principio", async () => {
    expect(await agregarAsistente(dueno, { title: "Dra.", name: "Bea Correo", username: "bea", email: "Bea@Ejemplo.test", phone: "+584141112233" })).toEqual({ invitado: true, aviso: "" });
    const temporal = await clave();
    expect((await correos()).at(-1).to).toEqual(["bea@ejemplo.test"]);
    expect((await listUsers(dueno)).find((u) => u.username === "bea")).toMatchObject({ full_name: "Dra. Bea Correo", role: "asistente", must_change: false, phone: "+584141112233" });
    await expect(login("bea", temporal)).rejects.toThrow(CrearClave);
    expect(await userBySession(await activarCuenta("bea", temporal.toLowerCase(), "la-de-bea-123"))).toMatchObject({ role: "asistente" });
    await expect(reenviarAsistente(dueno, await idDe("bea"), { email: "bea@ejemplo.test" })).rejects.toThrow("no está esperando");
  });

  it("reenviar corrige correo y teléfono y anula la clave anterior", async () => {
    await agregarAsistente(dueno, { name: "Cira Mal", username: "cira", email: "mal@ejemplo.test" });
    const primera = await clave();
    const id = await idDe("cira");
    expect(await reenviarAsistente(dueno, id, { email: "cira@ejemplo.test", phone: "0414-5556677" })).toBe("");
    await expect(login("cira", primera)).rejects.toThrow("incorrectos");
    expect(await sql("select 1 from audit_log where action='correo_de_invitacion_corregido' and entity_id=$1", [id])).toHaveLength(1);
    expect((await sql("select invite_email, phone from users where id=$1", [id]))[0]).toEqual({ invite_email: "cira@ejemplo.test", phone: "+584145556677" });
    await expect(reenviarAsistente(dueno, id, { email: "bea@ejemplo.test" })).rejects.toThrow("Revise los campos");
  });

  it("editar, desactivar y reactivar; nadie toca al dueño", async () => {
    const id = await idDe("ana");
    await editarAsistente(dueno, id, "Dra.", "Ana Ruiz");
    expect((await entrar("ana")).fullName).toBe("Dra. Ana Ruiz");
    await deactivateUser(dueno, id);
    await expect(login("ana", "la-mia-nueva-1")).rejects.toThrow("incorrectos");
    await reactivateUser(dueno, id);
    expect(await userBySession(await login("ana", "la-mia-nueva-1"))).toBeTruthy();
    await expect(deactivateUser(dueno, dueno.id)).rejects.toThrow("no encontrado");
    await expect(reactivateUser(dueno, dueno.id)).rejects.toThrow("no encontrado");
    await expect(editarAsistente(dueno, dueno.id, "", "Otro Nombre")).rejects.toThrow("no encontrado");
    await expect(reenviarAsistente(dueno, dueno.id, { email: "x@ejemplo.test" })).rejects.toThrow("no está esperando");
    await expect(darClaveTemporal(dueno, dueno.id)).rejects.toThrow("a sí mismo");
    const ana = await entrar("ana");
    await expect(async () => agregarAsistente(ana, { name: "Intrusa Uno", username: "intrusa", email: "i@ejemplo.test" })).rejects.toThrow("Solo el odontólogo");
    expect(() => editarAsistente(ana, id, "", "Intrusa Uno")).toThrow("Solo el odontólogo");
    await expect(reenviarAsistente(ana, id, { email: "x@ejemplo.test" })).rejects.toThrow("Solo el odontólogo");
    expect(() => reactivateUser(ana, id)).toThrow("Solo el odontólogo");
    await expect(listUsers(ana)).rejects.toThrow("Solo el odontólogo");
  });
});

describe("pantalla", () => {
  it("una lista con el dueño primero, estados y filtro", async () => {
    await addDoctor(dueno, { title: "Dr.", name: "Luis Lista", specialty: "Ortodoncia", access: "asistencial" });
    const baja = await addDoctor(dueno, { title: "Dra.", name: "Nora Baja", specialty: "Endodoncia", access: "admin", confirma: true });
    await setDoctorActive(dueno, baja.id, false);
    await addDoctor(dueno, { name: "Pia Invitada", specialty: "Periodoncia", access: "asistencial", username: "pia", email: "pia@ejemplo.test" });
    sesion.token = await createSession(dueno.id);
    const todo = await pagina();
    for (const t of ["Agregar persona", "Dra. Marta Dueña", "Odontólogo · dueño", "duena · Activo", "Dr. Luis Lista", "Sin acceso", "Desactivado", "Invitación enviada", "Dra. Ana Ruiz", "Reenviar invitación", "Reactivar"]) expect(todo).toContain(t);
    expect(todo.indexOf("Dra. Marta Dueña")).toBeLessThan(todo.indexOf("Dr. Luis Lista"));
    const medicos = await pagina({ ver: "medicos" });
    expect(medicos).toContain("Dr. Luis Lista");
    expect(medicos).not.toContain("Dra. Ana Ruiz");
    const asistentes = await pagina({ ver: "asistentes" });
    expect(asistentes).toContain("Dra. Ana Ruiz");
    expect(asistentes).not.toContain("Dr. Luis Lista");
    expect(asistentes).not.toContain("Odontólogo · dueño");
  });

  it("«Agregar persona» pregunta primero qué es, y cada alta pide lo suyo", async () => {
    const pregunta = await pagina({ agregar: "" });
    for (const t of ["Médico admin", "Médico asistencial", "Asistente", "No ve montos", "Reportes y Papeleo"]) expect(pregunta).toContain(t === "Reportes y Papeleo" ? "Reportes ni Papeleo" : t);
    expect(pregunta).not.toContain("<form");
    expect(await pagina({ agregar: "admin" })).toContain('name="confirma"');
    expect(await pagina({ agregar: "asistencial" })).not.toContain('name="confirma"');
    const asistente = await pagina({ agregar: "asistente" });
    // Todo obligatorio; sin contraseña inicial, y la especialidad solo para médicos.
    for (const campo of ["title", "name", "username", "email", "phone"]) expect(asistente, campo).toMatch(new RegExp(`<(input|select)[^>]*name="${campo}"[^>]*required|<(input|select)[^>]*required[^>]*name="${campo}"`));
    expect(asistente).not.toContain("Contraseña inicial");
    expect(asistente).not.toContain('type="password"');
    expect(asistente).not.toContain('name="specialty"');
    const medico = await pagina({ agregar: "asistencial" });
    expect(medico).toMatch(/<select[^>]*name="specialty"[^>]*required|<select[^>]*required[^>]*name="specialty"/);
    expect(medico).not.toContain("Sin usuario");
    expect(await pagina({ agregar: "constructor" })).toContain("¿A quién va a agregar?");
  });

  it("Ajustes ya no lleva Médicos ni Usuarios; solo el acceso, y la página es del dueño y los Admin", async () => {
    sesion.token = await createSession(dueno.id);
    const ajustes = await texto(await SettingsPage());
    expect(ajustes).toContain('href="/usuarios"');
    expect(ajustes).not.toMatch(/respaldo/i); // las copias se hacen en el servidor
    for (const t of ["Agregar médico", "Agregar asistente", "<h2>Médicos</h2>", "<h2>Usuarios</h2>"]) expect(ajustes).not.toContain(t);
    sesion.token = await createSession(await idDe("vieja"));
    await expect(UsersPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRIGE");
    expect(await texto(await SettingsPage())).not.toContain('href="/usuarios"');
  });
});

describe("historia en papel entregada por la asistente", () => {
  const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xda, 1, 2, 3, 0xff, 0xd9]);
  const DOC = "a".repeat(24), DEL_MEDICO = "b".repeat(24);
  let paciente = "", asistente: User, ajena: User;
  const hoja = (doc: string, page: number, total: number) => ({ docId: doc, page, total, title: "Carpeta vieja", date: "", bytes: FOTO });
  const formulario = (doc: string, page: number, total: number) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ doc, page, total, title: "Carpeta vieja", date: "" })) f.set(k, String(v));
    f.set("file", new File([FOTO], "hoja.jpg"));
    return f;
  };
  const api = (id: string) => descargar(new Request("http://x/api/archivos/" + id), { params: Promise.resolve({ id }) });

  beforeAll(async () => {
    paciente = await createPatient(dueno, { full_name: "Paciente Papel" });
    asistente = await entrar("vieja");
    ajena = await entrar("ana");
    await sql("insert into clinics (id, name) values ('cli_ajena','Ajeno')");
    await sql("update users set clinic_id='cli_ajena' where id=$1", [ajena.id]);
    ajena = { ...ajena, clinicId: "cli_ajena" };
  });

  it("la sube por su acción; el médico ve quién fue", async () => {
    sesion.token = await createSession(asistente.id);
    expect(await subirPapelAction(paciente, formulario(DOC, 1, 2))).toEqual({ ok: "Guardada." });
    expect(await misCargas(asistente, paciente)).toMatchObject([{ title: "Carpeta vieja", hojas: 1, total: 2 }]);
    expect(await subirPapelAction(paciente, formulario(DOC, 2, 2))).toEqual({ ok: "Guardada." });
    expect(Object.keys((await misCargas(asistente, paciente))[0]).sort()).toEqual(["anulada", "created_at", "hojas", "title", "total"]);
    expect((await listPaperDocs(dueno, paciente))[0]).toMatchObject({ doc_id: DOC, hojas: 2, subido_por: "Vieja Asistente" });
    expect((await paperPages(dueno, paciente, DOC))[0].subido_por).toBe("Vieja Asistente");
    sesion.token = await createSession(dueno.id);
    expect(await texto(await PaperPage({ params: Promise.resolve({ id: paciente }) }))).toContain("Subido por Vieja Asistente");
  });

  it("no puede leer nada: ni por la dirección directa, ni su propia carga, ni la acción de los médicos", async () => {
    await subirPapel(dueno, paciente, hoja(DEL_MEDICO, 1, 2));
    const [propia] = await paperPages(dueno, paciente, DOC);
    const [delMedico] = await paperPages(dueno, paciente, DEL_MEDICO);
    for (const quien of [asistente, ajena]) {
      sesion.token = await createSession(quien.id);
      for (const id of [propia.id, delMedico.id]) {
        const r = await api(id);
        expect([401, 403]).toContain(r.status);
        expect(r.headers.get("content-disposition")).toBeNull();
      }
      await expect(PaperPage({ params: Promise.resolve({ id: paciente }) })).rejects.toThrow("REDIRIGE");
      await expect(PaperDocPage({ params: Promise.resolve({ id: paciente, doc: DOC }) })).rejects.toThrow("REDIRIGE");
      await expect(paperPageAction(paciente, formulario("c".repeat(24), 1, 1))).rejects.toThrow("REDIRIGE");
      await expect(readAttachment(quien, propia.id)).rejects.toThrow("Solo el odontólogo");
      await expect(paperPages(quien, paciente, DOC)).rejects.toThrow("Solo el odontólogo");
      await expect(listPaperDocs(quien, paciente)).rejects.toThrow("Solo el odontólogo");
      await expect(listAttachments(quien, paciente)).rejects.toThrow("Solo el odontólogo");
    }
    sesion.token = "";
    expect((await api(propia.id)).status).toBe(401);
  });

  it("su pantalla no enlaza ningún archivo ni muestra lo de otros; no añade a lo ajeno ni a otro consultorio", async () => {
    sesion.token = await createSession(asistente.id);
    const ver = async (subir?: string) => texto(await PatientPage({ params: Promise.resolve({ id: paciente }), searchParams: Promise.resolve({ subir }) }));
    expect(await ver()).toContain("Subir historia en papel");
    const pantalla = await ver("");
    expect(pantalla).toContain("Elegir fotos, PDF o Excel");
    expect(pantalla).toContain("2 hojas · guardada");
    expect(pantalla).not.toContain("faltan");
    expect(pantalla).not.toContain("/api/archivos");
    expect(pantalla).not.toContain("/papel/");
    expect(await subirPapelAction(paciente, formulario(DEL_MEDICO, 2, 2))).toEqual({ error: "Ese documento no se puede cambiar." });
    expect(await paperPages(dueno, paciente, DEL_MEDICO)).toHaveLength(1);
    sesion.token = await createSession(ajena.id);
    expect(await subirPapelAction(paciente, formulario("d".repeat(24), 1, 1))).toEqual({ error: "Paciente no encontrado." });
    await expect(PatientPage({ params: Promise.resolve({ id: paciente }), searchParams: Promise.resolve({ subir: "" }) })).rejects.toThrow("NO EXISTE");
    expect(await misCargas(ajena, paciente)).toEqual([]);
  });
});

describe("anular una carga y menú", () => {
  it("la anula un médico con motivo; la asistente solo ve «Anulada», sin el motivo", async () => {
    const [paciente] = await sql<{ id: string }>("select id from patients where full_name='Paciente Papel'");
    const params = Promise.resolve({ id: paciente.id });
    const doc = "a".repeat(24);
    const datos = new FormData();
    datos.set("reason", "Era de otra persona");
    const asistente = await entrar("vieja");
    sesion.token = await createSession(asistente.id);
    await expect(anularPapelAction(paciente.id, doc, {}, datos)).rejects.toThrow("REDIRIGE");

    sesion.token = await createSession(dueno.id);
    const vigente = await texto(await PaperDocPage({ params: Promise.resolve({ id: paciente.id, doc }) }));
    expect(vigente).toContain("Anular esta carga");
    expect(await anularPapelAction(paciente.id, doc, {}, new FormData())).toEqual({ error: "Escriba el motivo de la anulación." });
    expect(await anularPapelAction(paciente.id, doc, {}, datos)).toEqual({ ok: "Carga anulada." });
    const lista = await texto(await PaperPage({ params, searchParams: Promise.resolve({}) }));
    expect(lista).not.toContain("papel/" + doc);
    expect(lista).toContain("Ver anuladas (1)");
    const anuladas = await texto(await PaperPage({ params, searchParams: Promise.resolve({ anuladas: "" }) }));
    for (const t of ["<s>Carpeta vieja</s>", "Anulada por Dra. Marta Dueña", "Motivo: Era de otra persona", "papel/" + doc]) expect(anuladas).toContain(t);
    const abierta = await texto(await PaperDocPage({ params: Promise.resolve({ id: paciente.id, doc }) }));
    expect(abierta).toContain("Motivo: Era de otra persona");
    expect(abierta).toContain("stack no-print");
    expect(abierta).not.toContain("Anular esta carga");

    sesion.token = await createSession(asistente.id);
    const suya = await texto(await PatientPage({ params, searchParams: Promise.resolve({ subir: "" }) }));
    expect(suya).toContain("· Anulada");
    expect(suya).not.toContain("Era de otra persona");
  });

  it("en el teléfono, estando en Usuarios se marca Ajustes", async () => {
    const menu = await texto(Nav({ ocultos: [] }));
    expect(menu).toMatch(/class="active movil"[^>]*href="\/ajustes"|href="\/ajustes"[^>]*class="active movil"/);
    expect(menu.match(/href="\/ajustes"/g)).toHaveLength(2);
  });
});
