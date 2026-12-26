import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { statfs } from "node:fs/promises";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import { UserError, type User } from "@/lib/core";
import { sql } from "@/lib/db";
import { anotarFalla, codigoDe, MAX_NUEVAS_DIA, purgarFallas, rutaDe, VERSION } from "@/lib/fallas";
import { anotarErrorDeServidor } from "@/lib/fallas-servidor";
import { saveRate } from "@/lib/rates";
import { currentUser } from "@/lib/session";
import { sendMessage } from "@/lib/support/chat";
import { CONOCIDAS, conocidaDe, yaCorregida } from "@/lib/support/conocidas";
import { diagnosticar, estadoInstalacion, MAX_AUTOMATICAS_DIA, olvidarIntentoTasa, revisar } from "@/lib/support/diagnostico";
import { atender as mesa } from "@/lib/support/mesa";
import { dateKey } from "@/lib/time";
import { POST as postDiagnostico } from "@/app/api/soporte/diagnostico/route";
import { POST as postFalla } from "@/app/api/soporte/falla/route";
import { GET as getPublico } from "@/app/api/soporte/publico/route";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ currentUser: vi.fn() }));
vi.mock("@/lib/version", () => ({ version: () => "compilada-2" }));
vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof import("node:fs/promises")>()), statfs: vi.fn() }));

const clave = "clave-de-prueba-1";
let dentista: User, asistente: User, ajeno: User;
const entrar = async (u: string) => (await userBySession(await login(u, clave)))!;
const sinTasa = async () => {};
const revisarA = (u: User, extra: Parameters<typeof diagnosticar>[1] = {}) => diagnosticar(u, { v: "compilada-2", traerTasa: sinTasa, ...extra });
type Ticket = { numero: string; clinic_id: string; user_id: string; chat_id: string; summary: string; falla: string };
const tickets = () => sql<Ticket>("select numero, clinic_id, user_id, chat_id, summary, falla from support_tickets order by created_at");
const fallas = () => sql<Record<string, unknown>>("select * from fallas order by primera");
const hoyConTasa = async (u: User) => void (await saveRate(u, dateKey(), "200,50"));
const falla = (u: User, extra: Partial<Parameters<typeof anotarFalla>[0]> = {}) =>
  anotarFalla({ tipo: "pantalla", codigo: "TypeError", ruta: "/caja", clinicId: u.clinicId, userId: u.id, ...extra });

/** Como si la tabla no estuviera: así se prueba «no se pudo comprobar». */
async function sinTabla<T>(tabla: string, f: () => Promise<T>): Promise<T> {
  await sql(`alter table ${tabla} rename to ${tabla}_x`);
  try {
    return await f();
  } finally {
    await sql(`alter table ${tabla}_x rename to ${tabla}`);
  }
}

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.SUPPORT_AI_ENABLED;
  await setupClinic("Consultorio Uno", "J-1", { fullName: "Dr. Andrés Gil", username: "andres", password: clave });
  dentista = await entrar("andres");
  await addAssistant(dentista, { fullName: "Marta Ruiz", username: "marta", password: clave });
  await sql("update users set must_change=false where username='marta'");
  asistente = await entrar("marta");
  await sql("insert into clinics (id, name, rif) values ('cli-otra','Consultorio Ajeno','J-2')");
  await sql("insert into users (id, clinic_id, username, full_name, role, password_hash) select 'usr-otra','cli-otra','otra','Dra. Otra','odontologo', password_hash from users where id=$1", [dentista.id]);
  ajeno = await entrar("otra");
}, 60_000);

beforeEach(async () => {
  for (const t of ["support_tickets", "support_chats", "fallas", "backup_config", "fx_rates"]) await sql(`delete from ${t}`);
  await hoyConTasa(dentista);
  await hoyConTasa(ajeno);
  olvidarIntentoTasa();
  vi.mocked(statfs).mockReset();
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESEND_API_KEY;
  delete process.env.DATA_DIR_PRUEBA;
});

describe("registro de fallas", () => {
  it("agrupa las repetidas y guarda solo formas cerradas", async () => {
    await falla(dentista);
    await falla(dentista);
    await falla(dentista, { ruta: "/pacientes/p-123/editar?nombre=zulay" });
    const filas = await fallas();
    expect(filas.map((f) => [f.ruta, f.codigo, f.veces, f.version])).toEqual([
      ["/caja", "TypeError", 2, VERSION],
      ["/pacientes/[id]/editar", "TypeError", 1, VERSION],
    ]);
  });
  it("la ruta es el patrón de la app: sin parámetros ni ids; lo desconocido es «otra»", () => {
    expect(rutaDe("/pacientes/abc-123")).toBe("/pacientes/[id]");
    expect(rutaDe("/app/(app)/pacientes/[id]/page")).toBe("/pacientes/[id]");
    expect(rutaDe("/pacientes/nuevo")).toBe("/pacientes/nuevo");
    expect(rutaDe("/caja?q=Zulay#x")).toBe("/caja");
    expect(rutaDe("/pacientes/Zulay Prueba/algo-raro")).toBe("otra");
    expect(rutaDe(undefined)).toBe("");
  });
  it("el código nunca sale del mensaje", () => {
    expect(codigoDe(Object.assign(new TypeError("Zulay"), {}))).toBe("TypeError");
    expect(codigoDe(Object.assign(new Error("x"), { code: "23505" }))).toBe("23505");
    expect(codigoDe(Object.assign(new Error("x"), { code: "ENOSPC" }))).toBe("ENOSPC");
    expect(codigoDe(Object.assign(new Error("Zulay"), { code: "Zulay Prueba", digest: "98765@E1" }))).toBe("98765");
    expect(codigoDe(new Error("Zulay"))).toBe("Error");
    expect(codigoDe("Zulay")).toBe("Error");
  });
  it("con un nombre de paciente en el mensaje, la dirección y el cuerpo, nada de eso queda", async () => {
    const token = await login("andres", clave);
    const error = new Error("No se pudo guardar a Zulay Pruebaficticia: select * from patients where name='Zulay Pruebaficticia'");
    await anotarErrorDeServidor(error, { headers: { cookie: `x=1; odonto_sesion=${token}` } }, { routePath: "/pacientes/[id]" });
    await anotarErrorDeServidor(Object.assign(new Error("Zulay"), { name: "Zulay Pruebaficticia", code: "Zulay" }), { headers: {} }, { routePath: "/pacientes/Zulay-Pruebaficticia" });
    vi.mocked(currentUser).mockResolvedValue(dentista);
    await postFalla(pedir("/api/soporte/falla", { ruta: "/pacientes/zulay?n=Zulay", codigo: "Zulay Pruebaficticia" }));
    await postFalla(pedir("/api/soporte/falla", { ruta: "/pacientes/Zulay", codigo: "RangeError", mensaje: "Zulay" }));
    await revisarA(dentista);
    const todo = JSON.stringify([await fallas(), await sql("select * from support_tickets"), await sql("select * from audit_log")]);
    expect(todo).not.toMatch(/zulay|pruebaficticia|patients/i);
    // Sin fijar el orden: la base de prueba anota la hora al milisegundo y puede empatar.
    const anotadas = (await fallas()).map((f) => [f.tipo, f.ruta, f.codigo, f.clinic_id].join("|")).sort();
    expect(anotadas).toEqual([
      ["pantalla", "/pacientes/[id]", "RangeError", dentista.clinicId],
      ["servidor", "/pacientes/[id]", "Error", ""],
      ["servidor", "/pacientes/[id]", "Error", dentista.clinicId],
    ].map((f) => f.join("|")).sort());
  });
  it("un aviso para la persona o un salto de Next no son fallas; una versión vieja se anota como tal", async () => {
    await anotarErrorDeServidor(new UserError("Esa hora está ocupada."), { headers: {} }, { routePath: "/agenda" });
    await anotarErrorDeServidor(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;a" }), { headers: {} }, { routePath: "/agenda" });
    expect(await fallas()).toEqual([]);
    await anotarErrorDeServidor(new Error('Failed to find Server Action "abc"'), { headers: {} }, { routePath: "/agenda" });
    expect(await fallas()).toMatchObject([{ tipo: "version", codigo: "VersionViejaError" }]);
  });
  it("si no se puede registrar, quien llamó sigue igual", async () => {
    await sinTabla("fallas", async () => {
      await expect(anotarFalla({ tipo: "tasa", codigo: "Error" })).resolves.toBeUndefined();
      await expect(anotarErrorDeServidor(new Error("x"), { headers: {} }, { routePath: "/caja" })).resolves.toBeUndefined();
    });
  });
  it("tope de fallas nuevas al día, sin dejar de contar las que ya están", async () => {
    await sql(`insert into fallas (tipo, codigo, version) select 'tasa', 'C' || n, '${VERSION}' from generate_series(1, ${MAX_NUEVAS_DIA}) n`);
    await anotarFalla({ tipo: "tasa", codigo: "Nueva" });
    await anotarFalla({ tipo: "tasa", codigo: "C1" });
    expect((await sql<{ n: number }>("select count(*)::int as n from fallas"))[0].n).toBe(MAX_NUEVAS_DIA);
    expect((await sql<{ veces: number }>("select veces from fallas where codigo='C1'"))[0].veces).toBe(2);
  });
  it("a los 90 días se borran", async () => {
    await anotarFalla({ tipo: "tasa", codigo: "Vieja" });
    await anotarFalla({ tipo: "tasa", codigo: "Nueva" });
    await sql("update fallas set ultima = now() - interval '91 days' where codigo='Vieja'");
    await purgarFallas();
    expect((await fallas()).map((f) => f.codigo)).toEqual(["Nueva"]);
  });
});

describe("cada revisión: bien, mal y sin poder comprobar", () => {
  it("todo bien", async () => {
    expect(await revisarA(dentista)).toEqual({ texto: "Revisé la plataforma y todo funciona. ¿En qué te ayudo?", estado: "bien", claves: [] });
    expect(await tickets()).toEqual([]);
  });
  it("una revisión que no contesta a tiempo es «sin comprobar», no «bien» ni «mal»", async () => {
    expect((await revisar("base", () => new Promise(() => {}), { alFallar: "mal", ms: 20 })).estado).toBe("sin_comprobar");
    expect((await revisar("base", async () => { throw new Error("x"); }, { alFallar: "mal" })).estado).toBe("mal");
  });
  it("versión: distinta pide actualizar sin abrir solicitud; desconocida no se da por buena", async () => {
    const vieja = await revisarA(dentista, { v: "compilada-1" });
    expect(vieja).toMatchObject({ estado: "mal", actualizar: true, claves: ["version"] });
    expect(vieja.texto).toContain("«Actualizar»");
    expect(vieja.texto).not.toContain("todo funciona");
    expect((await revisarA(dentista, { v: undefined })).texto).toBe("No encontré fallas, pero no pude comprobar la versión de tu pantalla. ¿En qué te ayudo?");
    expect(await tickets()).toEqual([]);
  });
  it("base y archivos: si no aceptan escribir es falla; sin poder registrar la solicitud no se dice «reportada»", async () => {
    await sinTabla("latido", async () => {
      const r = await revisarA(dentista);
      expect(r.claves).toEqual(["archivos", "base"]);
      expect(r.texto).toContain("Detecté fallas en la base de datos y el guardado de archivos y ya quedaron reportadas.");
    });
    await sql("delete from support_tickets");
    await sinTabla("latido", () =>
      sinTabla("support_tickets", async () => {
        const r = await revisarA(dentista);
        expect(r.texto).toContain("pero no pude registrar la solicitud");
        expect(r.texto).not.toContain("reportada");
      }),
    );
  });
  it("archivos: disco casi lleno", async () => {
    const antes = process.env.DATA_DIR;
    vi.mocked(statfs).mockResolvedValue({ bavail: 10, bsize: 4096 } as never);
    process.env.DATA_DIR = "data/pg"; // la base ya está abierta en memoria; solo cambia qué disco se mira
    try {
      expect((await revisarA(dentista)).claves).toEqual(["archivos"]);
      await sql("delete from support_tickets");
      vi.mocked(statfs).mockResolvedValue({ bavail: 10_000_000, bsize: 4096 } as never);
      expect((await revisarA(dentista)).estado).toBe("bien");
    } finally {
      process.env.DATA_DIR = antes;
    }
  });
  it("tasa: la de hace 3 días vale (fin de semana o feriado) y no se vuelve a pedir", async () => {
    await sql("delete from fx_rates");
    await sql("insert into fx_rates (clinic_id, rate_date, rate, source, created_by) values ($1, $2::date - 3, 200, 'bcv', $3)", [dentista.clinicId, dateKey(), dentista.id]);
    const traerTasa = vi.fn(sinTasa);
    expect((await revisarA(dentista, { traerTasa })).estado).toBe("bien");
    expect(traerTasa).not.toHaveBeenCalled();
  });
  it("tasa: si falta, se pide una vez; si llega, lo dice; si no, queda reportada", async () => {
    await sql("delete from fx_rates");
    const llega = await revisarA(dentista, { traerTasa: () => hoyConTasa(dentista) });
    expect(llega).toMatchObject({ estado: "bien" });
    expect(llega.texto).toContain("La tasa BCV estaba atrasada y ya la actualicé.");
    await sql("delete from fx_rates");
    olvidarIntentoTasa();
    const traerTasa = vi.fn(async () => { throw new Error("sin internet"); });
    const mal = await revisarA(dentista, { traerTasa });
    expect(mal.texto).toContain("Detecté una falla en la tasa del BCV y ya quedó reportada.");
    expect(mal.texto).toContain("Si es por eso, te aviso aquí cuando esté lista. ¿O es otra cosa?");
    await revisarA(dentista, { traerTasa });
    expect(traerTasa).toHaveBeenCalledTimes(1); // no se le pide al BCV en cada apertura
  });
  it("tasa: no se puede comprobar; y quien no ve dinero no oye de ella", async () => {
    await sinTabla("fx_rates", async () => {
      expect((await revisarA(dentista)).texto).toContain("no pude comprobar la tasa del BCV");
    });
    await sql("delete from fx_rates");
    await sql("update users set role='asistencial' where id=$1", [asistente.id]);
    try {
      expect((await revisarA({ ...asistente, role: "asistencial" })).estado).toBe("bien");
    } finally {
      await sql("update users set role='asistente' where id=$1", [asistente.id]);
    }
  });
  it("correo: apagado a propósito no es falla; encendido, sí si acaba de fallar; sin poder mirar, lo dice", async () => {
    await anotarFalla({ tipo: "correo", codigo: "HTTP_500" });
    expect((await revisarA(dentista)).estado).toBe("bien");
    process.env.RESET_EMAIL_ENABLED = "true";
    process.env.RESEND_API_KEY = "clave-ficticia";
    expect((await revisarA(dentista)).claves).toEqual(["correo"]);
    await sql("delete from fallas");
    await sql("delete from support_tickets");
    expect((await revisarA(dentista)).estado).toBe("bien");
    await sinTabla("fallas", async () => {
      expect((await revisarA(dentista)).texto).toContain("no pude comprobar el correo y las fallas recientes");
    });
  });
  it("copia de seguridad: sin configurar no es falla; con error sí; la asistente no oye de ella", async () => {
    expect((await revisarA(dentista)).estado).toBe("bien");
    await sql("insert into backup_config (clinic_id, folder, salt_hex, key_hex, last_error) values ($1,'/x','00','00','EACCES en /x')", [dentista.clinicId]);
    const r = await revisarA(dentista);
    expect(r.claves).toEqual(["respaldo"]);
    expect(r.texto).not.toContain("/x");
    expect((await revisarA(asistente)).estado).toBe("bien");
    await sql("delete from support_tickets");
    await sql("update backup_config set last_error=null");
    expect((await revisarA(dentista)).estado).toBe("bien");
    await sinTabla("backup_config", async () => {
      expect((await revisarA(dentista)).texto).toContain("no pude comprobar la copia de seguridad");
    });
  });
  it("fallas recientes de ESTA persona: se cuentan las suyas, de esta versión y de las últimas 24 horas", async () => {
    await falla(asistente);
    await falla(ajeno);
    expect((await revisarA(dentista)).estado).toBe("bien");
    await falla(dentista, { ruta: "/pacientes" });
    await sql("update fallas set version='0.0.1' where user_id=$1", [dentista.id]);
    expect((await revisarA(dentista)).estado).toBe("bien");
    await sql("update fallas set version=$2, ultima = now() - interval '25 hours' where user_id=$1", [dentista.id, VERSION]);
    expect((await revisarA(dentista)).estado).toBe("bien");
    await falla(dentista, { ruta: "/pacientes" });
    expect((await revisarA(dentista)).texto).toContain("Detecté una falla en la pantalla «Pacientes» y ya quedó reportada.");
  });
});

describe("una sola solicitud por falla", () => {
  it("repetir o abrir dos a la vez no crea más; otra persona del consultorio se suma sin promesa de aviso", async () => {
    process.env.RESET_EMAIL_ENABLED = "true";
    process.env.RESEND_API_KEY = "clave-ficticia";
    await anotarFalla({ tipo: "correo", codigo: "HTTP_500" });
    await Promise.all([revisarA(dentista), revisarA(dentista)]);
    const primera = await revisarA(dentista);
    expect(await tickets()).toHaveLength(1);
    expect(primera.chatId).toBe((await tickets())[0].chat_id);
    const otra = await revisarA(asistente);
    await revisarA(asistente);
    const [t] = await tickets();
    expect(await tickets()).toHaveLength(1);
    expect(otra.texto).toContain(`ya la tiene reportada (solicitud n.º ${t.numero})`);
    expect(otra.texto).not.toContain("te aviso");
    expect(otra.chatId).toBeUndefined();
    expect(t.summary.match(/otra persona/g)).toHaveLength(1);
    expect(t.summary).not.toMatch(/Andrés|Marta/);
  });
  it("resuelta, la misma falla vieja no reabre; una nueva sí", async () => {
    await falla(dentista);
    await revisarA(dentista);
    await sql("update support_tickets set status='resuelto', resolved_at=now()");
    expect((await revisarA(dentista)).estado).toBe("bien");
    await falla(dentista);
    await revisarA(dentista);
    expect(await tickets()).toHaveLength(2);
  });
  it("tope diario de solicitudes automáticas; y no gastan el cupo de la persona", async () => {
    const rutas = ["/caja", "/pacientes", "/agenda", "/gastos", "/papeleo", "/precios", "/reportes"];
    for (const ruta of rutas) {
      await falla(dentista, { ruta });
      await revisarA(dentista);
      await sql("delete from fallas");
    }
    expect(await tickets()).toHaveLength(MAX_AUTOMATICAS_DIA);
    const { chatId } = await sendMessage(dentista, null, "la impresora no responde");
    await sendMessage(dentista, chatId, "quiero soporte avanzado");
    await sendMessage(dentista, chatId, "envíalo");
    expect((await tickets()).filter((t) => !t.falla)).toHaveLength(1);
  });
  it("entra en la conversación abierta, salvo que ya tenga otra solicitud, y «sí» no crea otra", async () => {
    const { chatId } = await sendMessage(dentista, null, "hola");
    await falla(dentista);
    const r = await revisarA(dentista, { chatId });
    expect(r.chatId).toBe(chatId);
    await sendMessage(dentista, chatId, "sí", undefined, true);
    expect(await tickets()).toHaveLength(1);
    await falla(dentista, { ruta: "/agenda" });
    const dos = await revisarA(dentista, { chatId });
    expect(dos.chatId).not.toBe(chatId);
  });
});

describe("aislamiento entre consultorios y roles", () => {
  it("las fallas y solicitudes de uno no aparecen en el otro", async () => {
    await sql("insert into backup_config (clinic_id, folder, salt_hex, key_hex, last_error) values ('cli-otra','/x','00','00','x')");
    await falla(ajeno);
    expect((await revisarA(dentista)).estado).toBe("bien");
    const suya = await revisarA(ajeno);
    expect(suya.claves).toEqual(["pantalla:/caja:TypeError", "respaldo"]);
    expect((await tickets()).every((t) => t.clinic_id === "cli-otra" && t.user_id === ajeno.id)).toBe(true);
    // La misma falla en el otro consultorio es otra solicitud, y no se entera de la primera.
    await falla(dentista);
    const mia = await revisarA(dentista, { chatId: suya.chatId });
    expect(mia.texto).not.toContain("tu consultorio ya la tiene");
    expect(mia.chatId).not.toBe(suya.chatId);
  });
  it("las rutas piden sesión y el mismo origen", async () => {
    vi.mocked(currentUser).mockResolvedValue(null);
    expect((await postDiagnostico(pedir("/api/soporte/diagnostico", { v: "compilada-2" }))).status).toBe(401);
    expect((await postFalla(pedir("/api/soporte/falla", { ruta: "/caja", codigo: "TypeError" }))).status).toBe(401);
    vi.mocked(currentUser).mockResolvedValue(asistente);
    expect((await postDiagnostico(pedir("/api/soporte/diagnostico", {}, "https://otro.example"))).status).toBe(403);
    expect((await postFalla(pedir("/api/soporte/falla", { ruta: "/caja", codigo: "TypeError" }, "https://otro.example"))).status).toBe(403);
    expect((await postDiagnostico(pedir("/api/soporte/diagnostico", { v: "compilada-2" }))).status).toBe(200);
    expect(await fallas()).toEqual([]);
  });
  it("sin sesión solo lo general: nada del consultorio ni de usuarios", async () => {
    delete process.env.SUPPORT_PUBLIC_ENABLED;
    expect((await getPublico()).status).toBe(404);
    process.env.SUPPORT_PUBLIC_ENABLED = "true";
    await sql("insert into backup_config (clinic_id, folder, salt_hex, key_hex, last_error) values ($1,'/x','00','00','x')", [dentista.clinicId]);
    const cuerpo = await (await getPublico()).json();
    expect(cuerpo).toEqual({ texto: "Revisé la plataforma y está funcionando. ¿En qué te ayudo?", estado: "bien" });
    expect(await tickets()).toEqual([]);
    delete process.env.SUPPORT_PUBLIC_ENABLED;
  });
});

describe("fallas conocidas", () => {
  it("solo casos de este código, sin WhatsApp; dice si la versión instalada ya lo corrige", () => {
    expect(CONOCIDAS.map((c) => c.tipo)).toEqual(["version", "tasa", "tasa", "respaldo"]);
    expect(conocidaDe({ tipo: "tasa", codigo: "UNABLE_TO_VERIFY_LEAF_SIGNATURE", ruta: "" })?.arreglo).toContain("bcv-ca");
    expect(conocidaDe({ tipo: "pantalla", codigo: "TypeError", ruta: "/caja" })).toBeUndefined();
    const corregida = { ...CONOCIDAS[0], desde: "0.10.0" };
    expect(yaCorregida(corregida, "0.9.3", "0.10.0")).toBe(true);
    expect(yaCorregida(corregida, "0.10.0", "0.11.0")).toBe(false);
    expect(yaCorregida(corregida, "0.9.3", "0.9.9")).toBe(false);
  });
});

describe("estado de la instalación", () => {
  it("por el socket local: versión, revisiones y fallas agrupadas, sin personas ni consultorios", async () => {
    await falla(dentista);
    await falla(asistente);
    await anotarFalla({ tipo: "tasa", codigo: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
    const antes = await sql("select * from latido");
    const r = (await mesa({ accion: "estado" })) as Awaited<ReturnType<typeof estadoInstalacion>>;
    expect(r.version).toBe(VERSION);
    expect(r.revisiones).toEqual({ base: "bien", archivos: "bien", tasa: "bien", correo: "apagado", respaldo: "apagado" });
    expect([...(r.fallas as { tipo: string }[])].sort((a, b) => b.tipo.localeCompare(a.tipo))).toMatchObject([
      { tipo: "tasa", codigo: "UNABLE_TO_VERIFY_LEAF_SIGNATURE", veces: 1, conocida: "No se puede leer la tasa: certificado del BCV", corregida: false },
      { tipo: "pantalla", ruta: "/caja", codigo: "TypeError", veces: 2 },
    ]);
    const texto = JSON.stringify(r);
    for (const secreto of ["Andrés", "Marta", "Consultorio", dentista.id, dentista.clinicId, "usr-", "cli-", "whatsapp"]) expect(texto).not.toContain(secreto);
    expect(await sql("select * from latido")).toEqual(antes); // solo lee
  });
});

function pedir(ruta: string, cuerpo: unknown, origen = "http://localhost"): Request {
  return new Request(`http://localhost${ruta}`, { method: "POST", headers: { "content-type": "application/json", origin: origen, host: "localhost" }, body: JSON.stringify(cuerpo) });
}

describe("con dos fallas a la vez", () => {
  it("habla en plural y abre una solicitud por cada una", async () => {
    await falla(dentista, { ruta: "/caja" });
    await falla(dentista, { ruta: "/pacientes" });
    const r = await revisarA(dentista);
    expect(r.texto).toContain("Detecté fallas en la pantalla «");
    expect(r.texto).toContain("y ya quedaron reportadas. Si es por alguna de ellas, te aviso aquí");
    expect(await tickets()).toHaveLength(2);
  });
});
