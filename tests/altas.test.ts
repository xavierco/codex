/** Alta de personas (datos obligatorios, primer ingreso) y «Dar contraseña temporal»: quién puede, qué anula y qué queda. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sesion = vi.hoisted(() => ({ token: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "odonto_sesion" ? { value: sesion.token } : undefined), set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRIGE ${u}`); }, notFound: () => {}, usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { activarAction, addAssistantAction, addDoctorAction, darTemporalAction, loginAction } from "@/app/actions";
import EmailReminder from "@/components/EmailReminder";
import { activarCuenta, createSession, CrearClave, login, recoverAccount, createRecoveryCode, userBySession, setupClinic } from "@/lib/accounts";
import { altaPersona } from "@/lib/alta";
import { reenviarAsistente } from "@/lib/asistentes";
import { CamposError, type User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { cuentas, darAcceso, medicos, updateDoctor } from "@/lib/doctors";
import { claveTemporalDe, darClaveTemporal, marcarAvisoTemporalVisto, restablecerConCodigo, solicitarRestablecimiento } from "@/lib/email-reset";

let dueno: User, carpeta = "", buzon = "";
const form = (datos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(datos)) f.set(k, v);
  return f;
};
const idDe = async (username: string) => (await sql<{ id: string }>("select id from users where username=$1", [username]))[0].id;
const entrar = async (username: string) => (await userBySession(await createSession(await idDe(username))))!;
const correos = async () => (await readFile(buzon, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const invitacion = async () => /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec((await correos()).at(-1).text)![0];
const fila = async (username: string) => (await sql("select email, invite_email, phone, wa_soporte_at, specialty, ya_entro from users where username=$1", [username]))[0] as Record<string, unknown>;
const persona = (username: string, extra: Record<string, string> = {}) => ({
  title: "Dra.", name: `Persona ${username}`, username, email: `${username}@ejemplo.test`, phone: "0414-1234567", prefijo: "58", specialty: "Ortodoncia", access: "asistencial", ...extra,
});

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  carpeta = await mkdtemp(path.join(tmpdir(), "altas-"));
  buzon = path.join(carpeta, "buzon.jsonl");
  await writeFile(buzon, "");
  process.env.RESET_EMAIL_ENABLED = "true";
  process.env.RESET_EMAIL_OUTBOX = buzon;
  const id = await setupClinic("Consultorio Altas", "", { fullName: "Dra. Dueña", username: "duena", password: "clave-larga-1" });
  dueno = (await userBySession(await createSession(id)))!;
  sesion.token = await createSession(id);
});

afterAll(async () => {
  await closeDb();
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESET_EMAIL_OUTBOX;
  await rm(carpeta, { recursive: true, force: true });
});

describe("alta: todos los datos, con el error en cada campo", () => {
  it("vacío: marca cada campo y no crea nada; la asistente no lleva especialidad", async () => {
    const medico = await addDoctorAction({}, form({ access: "asistencial" }));
    expect(Object.keys(medico.campos!).sort()).toEqual(["email", "name", "phone", "specialty", "title", "username"]);
    const asistente = await addAssistantAction({}, form({}));
    expect(Object.keys(asistente.campos!).sort()).toEqual(["email", "name", "phone", "title", "username"]);
    expect(await sql("select 1 from users")).toHaveLength(1);
    expect(await sql("select 1 from doctors")).toHaveLength(0);
  });

  it("guarda correo y teléfono desde el alta, sin permiso de WhatsApp puesto por otro", async () => {
    expect(await altaPersona(dueno, persona("ana"), false)).toMatchObject({ invitado: true, aviso: "" });
    expect(await fila("ana")).toMatchObject({ invite_email: "ana@ejemplo.test", email: null, phone: "+584141234567", wa_soporte_at: null });
  });

  it("usuario repetido y correo de otra cuenta (confirmado o invitado) se rechazan en su campo", async () => {
    const e = await altaPersona(dueno, persona("ana", { email: "ANA@ejemplo.test" }), true).catch((x) => x as CamposError);
    expect((e as CamposError).campos).toEqual({ username: "Ese usuario ya existe.", email: "Ese correo ya está en uso en otra cuenta." });
    await sql("update users set email='duena@ejemplo.test' where username='duena'");
    await expect(altaPersona(dueno, persona("otra", { email: "duena@ejemplo.test" }), true)).rejects.toThrow("Revise");
  });

  it("primer ingreso: solo crea su contraseña; ve su teléfono, decide lo de WhatsApp y no se le pide nada más", async () => {
    const clave = await invitacion();
    const paso = await loginAction({}, form({ username: "ana", password: clave }));
    expect(paso.movil).toEqual({ prefijo: "58", numero: "0414-1234567" });
    await expect(activarCuenta("ana", clave, "la-de-ana-123", { prefijo: "58", telefono: "12", whatsapp: true })).rejects.toThrow("Revise");
    await expect(activarAction({}, form({ username: "ana", temporal: clave, password: "la-de-ana-123", password2: "la-de-ana-123", phone_prefix: "58", phone: "0424-7654321", whatsapp_soporte: "on" }))).rejects.toThrow("REDIRIGE /");
    expect(await fila("ana")).toMatchObject({ email: "ana@ejemplo.test", invite_email: null, phone: "+584247654321", ya_entro: true });
    expect((await fila("ana")).wa_soporte_at).toBeTruthy();
    expect(await EmailReminder({ user: await entrar("ana") })).toBeNull();
    // Ya entró: nadie le corrige correo ni teléfono.
    const [{ id }] = await sql<{ id: string }>("select id from doctors");
    await expect(darAcceso(dueno, id, { email: "intruso@ejemplo.test" })).rejects.toThrow("Ya entró");
  });
});

describe("dar contraseña temporal", () => {
  let ana = "", admin: User, asistencial: User, asistente: User;

  beforeAll(async () => {
    ana = await idDe("ana");
    await altaPersona(dueno, { ...persona("jefe", { access: "admin" }), confirma: true }, false);
    await activarCuenta("jefe", await invitacion(), "la-del-jefe-1");
    await altaPersona(dueno, persona("asis"), true);
    await activarCuenta("asis", await invitacion(), "la-de-asis-12");
    admin = await entrar("jefe");
    asistencial = await entrar("ana");
    asistente = await entrar("asis");
  });

  it("solo el dueño y los Admin; nunca al dueño, a sí mismo ni a otro consultorio", async () => {
    for (const quien of [asistencial, asistente]) await expect(darClaveTemporal(quien, admin.id)).rejects.toThrow("Solo el odontólogo");
    await expect(darClaveTemporal(admin, dueno.id)).rejects.toThrow("Al dueño");
    await expect(darClaveTemporal(dueno, dueno.id)).rejects.toThrow("a sí mismo");
    await expect(darClaveTemporal(admin, admin.id)).rejects.toThrow("a sí mismo");
    await sql("insert into clinics (id, name) values ('cli-otro','Otro')");
    const ajeno: User = { ...dueno, id: "usr-ajeno", clinicId: "cli-otro" };
    for (const id of [ana, asistente.id]) await expect(darClaveTemporal(ajeno, id)).rejects.toThrow("Usuario no encontrado");
    sesion.token = await createSession(asistente.id);
    await expect(darTemporalAction(ana, {})).rejects.toThrow();
    sesion.token = await createSession(dueno.id);
  });

  it("se ve una vez, solo queda su huella; anula contraseña y sesiones, avisa y queda auditado", async () => {
    const token = await createSession(ana);
    await sql("insert into webauthn_credentials (id, user_id, public_key, counter) values ('cred-1',$1,'x',0)", [ana]).catch(() => {});
    const r = await darTemporalAction(ana, {});
    expect(r.clave).toMatch(/^[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
    expect(await userBySession(token)).toBeNull();
    expect(await sql("select 1 from webauthn_credentials where user_id=$1", [ana])).toHaveLength(0);
    await expect(login("ana", "la-de-ana-123")).rejects.toThrow("incorrectos");
    const sinGuiones = r.clave!.replace(/-/g, "");
    for (const tabla of ["users", "audit_log", "support_messages"]) expect(JSON.stringify(await sql(`select * from ${tabla}`))).not.toContain(sinGuiones);
    const aviso = (await correos()).at(-1);
    expect(aviso.to).toEqual(["ana@ejemplo.test"]);
    expect(aviso.text).toContain("Un administrador de su consultorio le dio una clave temporal. Si no lo pidió, avise.");
    expect(aviso.text).not.toContain(r.clave);
    expect(await sql("select user_id from audit_log where action='clave_temporal_dada' and entity_id=$1", [ana])).toEqual([{ user_id: dueno.id }]);
    expect((await cuentas(dueno)).get((await medicos(dueno))[1].id)).toMatchObject({ estado: "Con clave temporal", porEntrar: false });

    await expect(login("ana", r.clave!.toLowerCase())).rejects.toThrow(CrearClave);
    expect((await loginAction({}, form({ username: "ana", password: r.clave! }))).movil).toBeUndefined();
    const nueva = await activarCuenta("ana", r.clave!, "otra-de-ana-12");
    await expect(login("ana", r.clave!)).rejects.toThrow("incorrectos");
    const yo = (await userBySession(nueva))!;
    expect(await claveTemporalDe(yo.id)).toMatchObject({ por: "Dra. Dueña", visto: false });
    await marcarAvisoTemporalVisto(yo);
    expect(await claveTemporalDe(yo.id)).toMatchObject({ visto: true });
    // El correo que ya estaba confirmado sigue igual, y su consentimiento también.
    expect(await fila("ana")).toMatchObject({ email: "ana@ejemplo.test" });
    expect((await fila("ana")).wa_soporte_at).toBeTruthy();
  });

  it("entrar con ella no confirma el correo: no sirve para recuperar hasta confirmarlo; quien ya entró sigue sin ser editable", async () => {
    await altaPersona(dueno, persona("nueva"), true);
    const vieja = await invitacion();
    const id = await idDe("nueva");
    const { clave } = await darClaveTemporal(admin, id);
    await expect(login("nueva", vieja)).rejects.toThrow("incorrectos");
    await activarCuenta("nueva", clave, "la-nueva-123");
    expect(await fila("nueva")).toMatchObject({ email: null, invite_email: "nueva@ejemplo.test" });
    const n = (await correos()).length;
    await (await solicitarRestablecimiento("nueva@ejemplo.test", "10.0.0.1"))();
    expect(await correos()).toHaveLength(n);
    const usuaria = await entrar("nueva");
    const tarjeta = await EmailReminder({ user: usuaria });
    expect(renderToStaticMarkup(tarjeta!)).toContain("Confirma tu correo");
    // Otra temporal: sigue sin poder reenviarle invitación ni cambiarle el correo.
    await darClaveTemporal(dueno, id);
    await expect(reenviarAsistente(dueno, id, { email: "tomado@ejemplo.test" })).rejects.toThrow("no está esperando");
  });

  it("a un médico que ya firmó no se le cambia el nombre mientras tiene una temporal pendiente", async () => {
    await darClaveTemporal(dueno, ana);
    const doc = (await medicos(dueno)).find((m) => m.nombre === "Dra. Persona ana")!;
    await expect(updateDoctor(dueno, doc.id!, { title: "Dra.", name: "Otro Nombre", specialty: "Ortodoncia", access: "asistencial" })).rejects.toThrow("Ya entró");
  });

  it("la recuperación por correo deja sin efecto una temporal pendiente", async () => {
    await (await solicitarRestablecimiento("ana@ejemplo.test", "10.0.0.2"))();
    const codigo = /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec((await correos()).at(-1).text)![0];
    await restablecerConCodigo("ana@ejemplo.test", codigo, "recuperada-123", "10.0.0.2");
    expect(await userBySession(await login("ana", "recuperada-123"))).toBeTruthy();
    // Y el código de recuperación de un Admin también.
    const code = await createRecoveryCode(await entrar("jefe"), "la-del-jefe-1");
    await darClaveTemporal(dueno, admin.id);
    await recoverAccount("jefe", code, "jefe-recuperado-1");
    expect(await userBySession(await login("jefe", "jefe-recuperado-1"))).toBeTruthy();
  });

  it("vence a las 24 horas, y hay tope de emisiones y de intentos", async () => {
    const { clave } = await darClaveTemporal(dueno, asistente.id);
    for (let i = 0; i < 5; i++) await expect(login("asis", "mala-clave")).rejects.toThrow("incorrectos");
    await expect(login("asis", clave)).rejects.toThrow("Demasiados");
    const otra = await darClaveTemporal(dueno, asistente.id); // una nueva quita el bloqueo
    await sql("update users set invite_expires_at = now() - interval '1 minute' where id=$1", [asistente.id]);
    await expect(login("asis", otra.clave)).rejects.toThrow("venció");
    for (let i = 0; i < 3; i++) await darClaveTemporal(dueno, asistente.id);
    await expect(darClaveTemporal(dueno, asistente.id)).rejects.toThrow("Demasiados");
  });
});
