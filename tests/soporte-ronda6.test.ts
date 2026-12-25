import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { confirmarCorreo, correoDe, pedirCodigoActual, pedirConfirmacion } from "@/lib/email-reset";
import { cuando, enHorario, enviarAvisos, PLAZO_WHATSAPP_MS, zonaDe } from "@/lib/support/avisos";
import { avisoTicket, createTicket, marcarLeidas, respuestasDelEquipo, sendMessage } from "@/lib/support/chat";
import { atender } from "@/lib/support/mesa";
import { afirmaHecho, diceResuelto } from "@/lib/support/preguntas";
import { KB } from "@/lib/support/kb";
import { COMERCIAL } from "@/lib/support/kb-comercial";
import { kbIngreso } from "@/lib/support/kb-ingreso";
import { consultar } from "@/lib/support/public";
import * as textos from "@/lib/support/textos";
import { SOLO_AVISOS } from "@/lib/support/whatsapp";
import { processEvents } from "@/lib/whatsapp/inbound";

vi.mock("server-only", () => ({}));
const crear = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  return { default: class { static APIError = APIError; messages = { create: crear }; } };
});

const clave = "clave-de-prueba-1";
let dir: string, buzon: string;
let dentista: User, asistente: User;

type Correo = { to: string[]; subject: string; text: string; idempotencia: string };
const correos = () => readFileSync(buzon, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Correo);
const entrar = async (u: string) => (await userBySession(await login(u, clave)))!;
/** Hora de Caracas (UTC-4) del 10 de marzo de 2027 más «dia». */
const caracas = (hhmm: string, dia = 0) => new Date(Date.parse(`2027-03-10T${hhmm}:00-04:00`) + dia * 86_400_000);
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date()).replaceAll("-", "");

/** Sin IA: el problema, pedir soporte y no contestar preguntas. */
async function solicitud(user: User = dentista, texto = "la caja no abre") {
  const { chatId } = await sendMessage(user, null, texto);
  await sendMessage(user, chatId, "quiero soporte avanzado");
  await sendMessage(user, chatId, "envíalo");
  const [t] = await sql<{ id: string; numero: string }>("select id, numero from support_tickets where chat_id=$1", [chatId]);
  return { chatId, id: t.id, numero: t.numero };
}
type Ticket = { status: string; summary: string; turno_at: Date };
const ticket = async (id: string) => (await sql<Ticket>("select status, summary, turno_at from support_tickets where id=$1", [id]))[0];
/** El cliente lleva un minuto sin escribir (todo se corre igual: el orden no cambia). */
const callado = () => sql("update support_messages set created_at = created_at - interval '1 minute'");
const esperando = async () => (await atender({ accion: "esperando" })).esperando as string[];
const vista = (accion: string, numero: string, texto: string) => atender({ accion, numero, texto });
async function enviar(accion: string, numero: string, texto: string) {
  const { marca } = await vista(accion, numero, texto);
  return atender({ accion, numero, texto, confirmar: true, marca });
}
const decir = async (s: { chatId: string }, texto: string) => (await sendMessage(dentista, s.chatId, texto)).respuesta;
const conIA = (salida: Record<string, unknown>) => {
  process.env.SUPPORT_AI_ENABLED = "true";
  process.env.ANTHROPIC_API_KEY = "clave-ficticia";
  crear.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(salida) }] });
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ronda6-"));
  buzon = path.join(dir, "buzon.jsonl");
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.SUPPORT_AI_ENABLED;
  process.env.RESET_EMAIL_ENABLED = "true";
  await setupClinic("Consultorio Seis", "", { fullName: "Carla Rivas", username: "carla", password: clave });
  dentista = await entrar("carla");
  await addAssistant(dentista, { fullName: "Asis Seis", username: "asis", password: clave });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  asistente = await entrar("asis");
}, 60_000);

beforeEach(async () => {
  writeFileSync(buzon, "");
  process.env.RESET_EMAIL_OUTBOX = buzon;
  crear.mockReset();
  for (const t of ["support_messages", "support_tickets", "support_chats", "email_hits", "email_codes", "wa_inbound"]) await sql(`delete from ${t}`);
  await sql("update users set email='carla@ejemplo.test', phone=null, wa_soporte_at=null where id=$1", [dentista.id]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const v of ["SUPPORT_AI_ENABLED", "ANTHROPIC_API_KEY", "SUPPORT_WHATSAPP_ENABLED", "WHATSAPP_ENABLED", "WHATSAPP_MODE", "WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID"]) delete process.env[v];
});

afterAll(async () => {
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESET_EMAIL_OUTBOX;
  await closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("número AAAAMMDD-N", () => {
  it("consecutivo por día para toda la instalación, sin repetirse aunque entren a la vez", async () => {
    const hechas = await Promise.all([dentista, asistente, dentista, asistente].map((u, i) => createTicket(u, { categoria: "otro", resumen: `falla número ${i}` })));
    const numeros = hechas.map((h) => h.numero);
    expect(new Set(numeros).size).toBe(4);
    const [primero] = numeros.map((n) => Number(n.split("-")[1])).sort((a, b) => a - b);
    expect(numeros.sort()).toEqual([0, 1, 2, 3].map((i) => `${hoy()}-${primero + i}`).sort());
    expect(hechas[0].texto).toBe(avisoTicket(hechas[0].numero, false));
  });

  it("el día es el de Caracas y cada día empieza en 1; las anteriores reciben el suyo por fecha de creación", async () => {
    const db = new PGlite();
    const migraciones = readdirSync("migrations").sort();
    const aplicar = async (desde: boolean) => {
      for (const f of migraciones.filter((m) => (m < "018") === desde)) await db.exec(readFileSync(`migrations/${f}`, "utf8"));
    };
    await aplicar(true);
    const insertar = (id: string, fecha: string) => db.query("insert into support_tickets (id, clinic_id, user_id, category, summary, created_at) values ($1,'c','u','otro','algo',$2)", [id, fecha]);
    await insertar("tkt-c", "2026-12-24T03:59:00Z"); // 23:59 del 23 en Caracas
    await insertar("tkt-a", "2026-12-23T12:00:00Z");
    await insertar("tkt-b", "2026-12-24T04:00:00Z"); // ya es 24
    await aplicar(false);
    await insertar("tkt-d", "2026-12-23T20:00:00Z");
    await insertar("tkt-e", "2026-12-25T12:00:00Z");
    const filas = (await db.query<{ id: string; numero: string }>("select id, numero from support_tickets order by id")).rows;
    expect(filas.map((f) => `${f.id} ${f.numero}`)).toEqual(["tkt-a 20261223-1", "tkt-b 20261224-1", "tkt-c 20261223-2", "tkt-d 20261223-3", "tkt-e 20261225-1"]);
    await db.close();
  }, 60_000);

  it("adivinar un número no enseña nada: cada quien ve solo lo suyo", async () => {
    const s = await solicitud();
    await enviar("responder", s.numero, "Recarga la página.");
    expect((await respuestasDelEquipo(asistente))).toMatchObject({ sinLeer: 0, mensajes: [], caso: null });
    const { respuesta } = await sendMessage(asistente, null, `¿cómo va mi solicitud ${s.numero}?`);
    expect(respuesta).not.toContain(s.numero);
    expect(respuesta).not.toContain("Recarga");
    await expect(sendMessage(asistente, s.chatId, "hola")).rejects.toThrow("no existe");
  });
});

describe("contestar a soporte: la IA clasifica, el código pone la frase", () => {
  const PREGUNTA = "¿Qué dice exactamente el mensaje de error?";
  const LITERAL = "no se dice error raro no se pero creo que es problema mio gracias";

  it.each([
    ["contesta", "dice sin conexión", textos.CONTESTO, "contestó"],
    ["no_sabe", "no me acuerdo, la verdad", textos.NO_SABE, "no sabe"],
    ["se_culpa", LITERAL, textos.SE_CULPA, "se culpa o se rinde"],
    ["solo_agradece", "bueno, mil gracias por estar pendiente", textos.CIERRO_O_SIGO, "solo agradece o dice que ya no hace falta"],
  ])("%s", async (tipo, texto, frase, etiqueta) => {
    const s = await solicitud();
    await enviar("pedir", s.numero, PREGUNTA);
    conIA({ ya_dicho: "", tipo, falta: "" });
    expect(await decir(s, texto)).toBe(frase);
    expect(await ticket(s.id)).toMatchObject({ status: "abierto", summary: expect.stringContaining(`+ Respuesta: ${texto} [${etiqueta}]`) });
  });

  it("si la IA dice «resuelto» a la descripción de la falla, no se le cree", async () => {
    const s = await solicitud();
    await enviar("pedir", s.numero, "¿El cobro sale en cero o da un error?");
    conIA({ ya_dicho: "", tipo: "resuelto", falta: "" });
    expect(await decir(s, "sale en cero")).toBe(textos.CONTESTO);
  });

  it("la conversación real sin IA: no lo trata como un registro y no repite el número", async () => {
    const s = await solicitud();
    await enviar("pedir", s.numero, PREGUNTA);
    expect(await decir(s, LITERAL)).toBe(textos.SE_CULPA);
    const { mensajes } = await respuestasDelEquipo(dentista);
    expect(mensajes.find((m) => m.de === "equipo")?.texto).toBe(PREGUNTA);
    expect(mensajes.filter((m) => m.texto.includes(s.numero))).toHaveLength(1); // solo el de registro
  });

  it.each(["gracias", "muchas gracias por todo", "olvídalo"])("«%s» no cierra: pregunta y hace lo que diga", async (texto) => {
    const s = await solicitud();
    await enviar("pedir", s.numero, PREGUNTA);
    expect(await decir(s, texto)).toBe(textos.CIERRO_O_SIGO);
    expect((await ticket(s.id)).status).not.toBe("resuelto");
    expect(await decir(s, "sí")).toBe(textos.SIGUE_ABIERTA);
    expect((await ticket(s.id)).status).not.toBe("resuelto");
  });

  it.each(["ya", "listo", "sí, gracias", "ya quedó", "me funcionó"])("«¿Te funcionó?» → «%s» cierra", async (texto) => {
    const s = await solicitud();
    expect(await enviar("responder", s.numero, "Recarga la página.")).toMatchObject({ mensaje: "Recarga la página.\n\n¿Te funcionó?" });
    expect(await decir(s, texto)).toMatch(/^¡Qué bueno que ya quedó, .+! ¿Cierro tu solicitud n\.º [\w-]+\?$/);
    expect((await ticket(s.id)).status).toBe("en_curso"); // sin confirmar no se cierra
    expect(await decir(s, "sí")).toMatch(/^Listo, quedó cerrada\. Gracias por escribirnos, .+\. ¡Que tengas .+! Aquí estamos cuando nos necesites\.$/);
    expect((await ticket(s.id)).status).toBe("resuelto");
  });

  it.each(["sigue igual", "todavía no", "todavía", "no", "no me funcionó"])("«¿Te funcionó?» → «%s» la reabre", async (texto) => {
    const s = await solicitud();
    await enviar("responder", s.numero, "Recarga la página.");
    expect(await decir(s, texto)).toBe(textos.REABIERTA);
    expect((await ticket(s.id)).status).toBe("abierto");
  });

  it("si soporte ya termina preguntando no se le añade otra pregunta", async () => {
    const s = await solicitud();
    expect(await enviar("responder", s.numero, "Recarga la página. ¿Ya carga?")).toMatchObject({ mensaje: "Recarga la página. ¿Ya carga?" });
  });

  it("ningún texto fijo mezcla el «nosotros» salvo la frase de la muela", () => {
    const fijos = [textos.CONTESTO, textos.NO_SABE, textos.SE_CULPA, textos.CIERRO_O_SIGO, textos.despedida("Ana", "Buenas tardes", true), textos.REABIERTA, textos.SIGO, textos.SIGUE_ABIERTA, textos.cierroSolicitud("Ana", "1"), textos.QUE_FALTA, textos.CUENTAME, textos.CON_GUSTO, textos.AGREGADO, textos.DUDA_CASO, textos.OLVIDADO];
    for (const t of fijos) expect(t).not.toMatch(/responderemos|avisaremos|revisaremos|nosotros/i);
  });
});

describe("mientras soporte trabaja", () => {
  it.each(["ya funcionó", "ya quedó, era el internet", "ya me deja entrar", "ya no me sale el error", "se arregló solo"])("«%s»: pregunta si cierra, sin despertar a soporte", async (texto) => {
    const s = await solicitud();
    await callado();
    expect(await esperando()).toHaveLength(1);
    const antes = await esperando();
    await enviar("pedir", s.numero, "¿Desde cuándo?");
    expect(await decir(s, texto)).toMatch(/^¡Qué bueno que ya quedó, .+! ¿Cierro tu solicitud n\.º [\w-]+\?$/);
    await callado();
    expect(await esperando()).toEqual([]);
    expect((await ticket(s.id)).summary).toContain(`+ Dice que se resolvió: ${texto}`);
    expect(await decir(s, "sí")).toMatch(/^Listo, quedó cerrada\. Gracias por escribirnos, .+\. ¡Que tengas .+! Aquí estamos cuando nos necesites\.$/);
    expect((await ticket(s.id)).status).toBe("resuelto");
    expect(antes).toHaveLength(1);
    // Cancelados los recordatorios: pasan horas y no sale nada.
    await enviarAvisos(new Date(Date.now() + 26 * 3_600_000));
    expect(correos()).toHaveLength(0);
  });

  it("antes de que soporte la vea, resuelta no lo despierta; con el «sí» queda anotado cómo", async () => {
    const s = await solicitud();
    expect(await decir(s, "ya funcionó")).toMatch(/^¡Qué bueno que ya quedó, .+! ¿Cierro tu solicitud n\.º [\w-]+\?$/);
    await callado();
    expect(await esperando()).toEqual([]);
    expect(await decir(s, "sí, reinicié el router")).toMatch(/^Listo, quedó cerrada\. Gracias por escribirnos, .+\. ¡Que tengas .+! Aquí estamos cuando nos necesites\.$/);
    expect((await ticket(s.id)).summary).toContain("+ Cómo se resolvió: sí, reinicié el router");
  });

  it.each(["creo que ya funcionó", "ya funcionó pero a veces falla", "todavía no funciona", "no, ya no sé si funciona"])("con duda («%s») le llega a soporte", async (texto) => {
    expect(diceResuelto(texto)).toBe(false);
  });

  it.each(["no", "sigue igual", "creo que sí"])("a «¿Cierro la solicitud?» → «%s»: no cierra y le llega", async (texto) => {
    const s = await solicitud();
    await decir(s, "ya funcionó");
    expect(await decir(s, texto)).toBe(textos.QUE_FALTA);
    expect((await ticket(s.id)).status).toBe("abierto");
    await callado();
    expect(await esperando()).toHaveLength(1);
  });

  it("si añade datos: texto corto, sin repetir el registro, y soporte se entera una vez cuando deja de escribir", async () => {
    const s = await solicitud();
    await callado();
    await enviar("avance", s.numero, "Sigo en ello.");
    const [antes] = await esperando();
    await new Promise((r) => setTimeout(r, 1100));
    expect(await decir(s, "además pasa también en el teléfono")).toBe(textos.AGREGADO);
    expect(await decir(s, "se me olvidó: desde el lunes")).toBe(textos.AGREGADO);
    expect(await esperando()).toEqual([]); // sigue escribiendo
    await sql("update support_messages set created_at = created_at - interval '21 seconds'");
    const [despues, ...resto] = await esperando();
    expect(resto).toEqual([]);
    expect(despues).not.toBe(antes);
    expect(despues.split("@")[0]).toBe(s.id);
  });
});

describe("no escribir a destiempo", () => {
  it("si el cliente escribe entre la vista previa y el envío, no sale y enseña lo nuevo", async () => {
    const s = await solicitud();
    const primera = await vista("responder", s.numero, "Recarga la página.");
    expect(primera).toMatchObject({ enviado: false, marca: expect.stringMatching(/^[0-9a-f]{8}$/), nuevos: expect.arrayContaining([expect.stringContaining("la caja no abre")]) });
    await decir(s, "además ahora sale un error rojo");
    const r = await atender({ accion: "responder", numero: s.numero, texto: "Recarga la página.", confirmar: true, marca: primera.marca });
    expect(r).toMatchObject({ enviado: false, cambio: true, nuevos: [expect.stringContaining("error rojo")] });
    expect((await ticket(s.id)).status).toBe("abierto");
    expect((await respuestasDelEquipo(dentista)).mensajes.filter((m) => m.de === "equipo")).toEqual([]);
    expect(await atender({ accion: "responder", numero: s.numero, texto: "Recarga la página.", confirmar: true, marca: r.marca })).toMatchObject({ enviado: true });
  });

  it("si la cierra mientras respondo, no sale", async () => {
    const s = await solicitud();
    const { marca } = await vista("pedir", s.numero, "¿Qué navegador usas?");
    await decir(s, "ya funcionó");
    await decir(s, "sí");
    const r = await atender({ accion: "pedir", numero: s.numero, texto: "¿Qué navegador usas?", confirmar: true, marca });
    expect(r).toMatchObject({ enviado: false, cambio: true, estado: "cerrado" });
    expect((await ticket(s.id)).status).toBe("resuelto");
  });

  it("dos confirmaciones a la vez: sale una", async () => {
    const s = await solicitud();
    const { marca } = await vista("responder", s.numero, "Recarga la página.");
    const pedido = { accion: "responder", numero: s.numero, texto: "Recarga la página.", confirmar: true, marca };
    const r = await Promise.all([atender(pedido), atender(pedido)]);
    expect(r.map((x) => x.enviado).sort()).toEqual([false, true]);
    expect((await sql("select 1 from support_messages where role='equipo'"))).toHaveLength(1);
  });

  it("sin marca no se envía nada", async () => {
    const s = await solicitud();
    expect(await atender({ accion: "responder", numero: s.numero, texto: "Hola.", confirmar: true })).toEqual({ error: "Falta la marca de la vista previa: --confirmar <marca>." });
  });

  it("el aviso por fuera se comprueba justo antes: si está escribiendo, no sale", async () => {
    const s = await solicitud();
    await enviar("pedir", s.numero, "¿Qué navegador usas?");
    await sql("update support_messages set created_at = created_at - interval '30 seconds' where role='equipo'");
    await sql("insert into support_messages (id, chat_id, role, body) values ('sm-escribe',$1,'usuario','un momento')", [s.chatId]);
    await enviarAvisos(new Date(Date.now() + 3 * 60_000));
    expect(correos()).toHaveLength(0);
  });
});

describe("la IA no promete sin hacer", () => {
  const PROMESAS = [
    "Lo paso a soporte avanzado. Aún no tengo el detalle de lo que intentabas hacer, así que dime en una frase qué querías hacer.",
    "Claro, lo voy a pasar a soporte.", "Voy a registrarlo.", "Ya registré tu solicitud.", "He avisado al equipo técnico.", "Tu caso ya está registrado.",
    "Listo, ya lo escalé.", "Te avisaremos cuando esté.", "El equipo de soporte ya está al tanto.", "Estoy registrando tu solicitud.",
    "Lo envío al equipo de soporte.", "Soporte avanzado te contactará pronto.",
  ];
  const INOCENTES = [
    textos.OFRECER, "Si sigue igual, lo paso a soporte avanzado.", "Puedo pasarlo a soporte avanzado si quieres.", "El cobro queda registrado en Caja.",
    "Pulsa «Enviar» y el paciente recibirá el mensaje.", "Te paso los pasos:", textos.PRECIOS, textos.SOY_IA, textos.SOY_IA_PUBLICO, textos.SIN_IMAGENES, textos.SIN_REGISTRO,
  ];

  it.each(PROMESAS)("reconoce «%s»", (frase) => expect(afirmaHecho(frase)).toBe(true));
  it.each(INOCENTES)("no confunde «%s»", (frase) => expect(afirmaHecho(frase)).toBe(false));
  it("ninguna respuesta de la guía se toma por promesa", () => {
    const todas = [...KB, ...COMERCIAL].map((e) => e.respuesta).concat([...kbIngreso(true), ...kbIngreso(false)].map((e) => e.respuesta));
    expect(todas.filter(afirmaHecho)).toEqual([]);
  });

  it.each(PROMESAS)("aunque no marque «escalar», el servidor registra o pregunta: «%s»", async (frase) => {
    conIA({ entrada: frase, escalar: false, motivo: "", pregunta: "" });
    const { chatId, respuesta } = await sendMessage(dentista, null, "la caja no abre y sale un aviso rojo desde hoy al cobrar en la pantalla de Caja");
    expect(respuesta).not.toContain(frase.slice(0, 20));
    const [t] = await sql<{ numero: string }>("select numero from support_tickets where chat_id=$1", [chatId]);
    expect(respuesta).toBe(avisoTicket(t.numero, false));
  });

  it("en el chat público no se registra nada: se sustituye la frase", async () => {
    conIA({ en_tema: true, entrada: "Ya registré tu solicitud y el equipo te contactará." });
    expect((await consultar("no puedo entrar a mi cuenta", null, "203.0.113.9")).respuesta).toBe(textos.SIN_REGISTRO);
    expect(await sql("select 1 from support_tickets")).toEqual([]);
  });
});

describe("correo y teléfono", () => {
  const codigo = () => /es: ([A-Z0-9]{4}-?[A-Z0-9]{4})/.exec(correos().at(-1)!.text)![1];

  it("añadir el primer correo no pide contraseña y se confirma con el código", async () => {
    await sql("update users set email=null where id=$1", [asistente.id]);
    await pedirConfirmacion(asistente, "asis@ejemplo.test", "", "198.51.100.1");
    await confirmarCorreo(asistente, codigo(), "198.51.100.1");
    expect((await correoDe(asistente.id)).correo).toBe("asis@ejemplo.test");
    expect(correos()).toHaveLength(1); // sin correo anterior no hay a quién avisar
  });

  it("cambiarlo pide contraseña o el código del correo anterior, y avisa al anterior", async () => {
    await expect(pedirConfirmacion(dentista, "nuevo@ejemplo.test", "", "198.51.100.2")).rejects.toThrow("contraseña actual o el código");
    await expect(pedirConfirmacion(dentista, "nuevo@ejemplo.test", "mala-clave-9", "198.51.100.2")).rejects.toThrow("contraseña actual");
    await expect(pedirConfirmacion(dentista, "nuevo@ejemplo.test", "", "198.51.100.2", "AAAA-AAAA")).rejects.toThrow();
    expect(correos()).toHaveLength(0);
    await pedirCodigoActual(dentista, "198.51.100.2");
    expect(correos()[0].to).toEqual(["carla@ejemplo.test"]);
    const delAnterior = codigo();
    await pedirConfirmacion(dentista, "nuevo@ejemplo.test", "", "198.51.100.2", delAnterior);
    await expect(pedirConfirmacion(dentista, "otro@ejemplo.test", "", "198.51.100.2", delAnterior)).rejects.toThrow(); // un solo uso
    await confirmarCorreo(dentista, /es: (\S+)\n/.exec(correos()[1].text)![1], "198.51.100.2");
    expect((await correoDe(dentista.id)).correo).toBe("nuevo@ejemplo.test");
    expect(correos().at(-1)).toMatchObject({ to: ["carla@ejemplo.test"], subject: "El correo de tu cuenta de Citadent cambió" });
    expect(correos().at(-1)!.text).not.toContain("nuevo@");
  });

  it("también con la contraseña, y con tope de códigos por cuenta", async () => {
    await pedirConfirmacion(dentista, "a1@ejemplo.test", clave, "198.51.100.3");
    for (let i = 2; i <= 10; i++) await pedirConfirmacion(dentista, `a${i}@ejemplo.test`, clave, `198.51.100.${i + 10}`);
    await expect(pedirConfirmacion(dentista, "a11@ejemplo.test", clave, "198.51.100.40")).rejects.toThrow(/intentos|Demasiad|pedidos/i);
  });
});

describe("envío de avisos", () => {
  const llamadas: Record<string, unknown>[] = [];
  let meta: "ok" | "error" | "sin_respuesta" = "ok";
  const AHORA = () => Date.now() + 3 * 60_000;
  const aviso = async () => (await sql<{ canal: string; ok: boolean; intentos: number; wamid: string | null }>("select canal, ok, intentos, wamid from support_avisos"))[0];

  function encender() {
    Object.assign(process.env, { SUPPORT_WHATSAPP_ENABLED: "true", WHATSAPP_ENABLED: "true", WHATSAPP_MODE: "live", WHATSAPP_TOKEN: "ficticio", WHATSAPP_PHONE_ID: "1" });
    llamadas.length = 0;
    vi.stubGlobal("fetch", async (_url: string, o: { body: string }) => {
      llamadas.push(JSON.parse(o.body));
      if (meta === "sin_respuesta") throw new Error("timeout");
      return meta === "error" ? new Response(JSON.stringify({ error: { code: 132001 } }), { status: 400 }) : new Response(JSON.stringify({ messages: [{ id: "wamid.sop" }] }));
    });
  }
  async function preguntada() {
    await sql("update users set phone='+584141234567', wa_soporte_at=now() where id=$1", [dentista.id]);
    const s = await solicitud();
    await callado();
    await enviar("pedir", s.numero, "¿Qué navegador usas?");
    return s;
  }
  beforeEach(async () => {
    meta = "ok";
    await sql("delete from patients where phone like '%4141234567'");
    await sql("delete from wa_outbound");
  });

  it("correo que falla: un solo reintento con la misma clave", async () => {
    const s = await preguntada();
    process.env.RESET_EMAIL_OUTBOX = dir; // una carpeta: el envío falla
    await enviarAvisos(new Date(AHORA()));
    expect(await aviso()).toMatchObject({ canal: "correo", ok: false, intentos: 1 });
    process.env.RESET_EMAIL_OUTBOX = buzon;
    await enviarAvisos(new Date(AHORA() + 60_000));
    expect(correos()).toHaveLength(0);
    await enviarAvisos(new Date(AHORA() + 2 * 60_000));
    await enviarAvisos(new Date(AHORA() + 5 * 60_000));
    expect(correos()).toHaveLength(1);
    expect(correos()[0].idempotencia).toMatch(/^soporte-.*-1$/);
    expect(correos()[0].text).toContain(s.numero);
    expect(await aviso()).toMatchObject({ canal: "correo", ok: true, intentos: 2 });
  });

  it("si Meta no contesta no se manda correo hasta saber; al vencer el plazo, sí", async () => {
    encender();
    meta = "sin_respuesta";
    await preguntada();
    await enviarAvisos(new Date(AHORA()));
    expect(await aviso()).toMatchObject({ canal: "WhatsApp", ok: false });
    await enviarAvisos(new Date(AHORA() + PLAZO_WHATSAPP_MS - 1000));
    expect(correos()).toHaveLength(0);
    await enviarAvisos(new Date(AHORA() + PLAZO_WHATSAPP_MS));
    await enviarAvisos(new Date(AHORA() + PLAZO_WHATSAPP_MS + 60_000));
    expect(correos()).toHaveLength(1);
    expect(llamadas).toHaveLength(1);
  });

  it.each([
    ["delivered", 0],
    ["failed", 1],
  ] as const)("si luego el estado dice %s, correos: %i", async (status, van) => {
    encender();
    meta = "sin_respuesta";
    await preguntada();
    await enviarAvisos(new Date(AHORA()));
    const ref = llamadas[0].biz_opaque_callback_data as string;
    await processEvents([{ type: "status", eventKey: `wamid.tarde:${status}`, wamid: "wamid.tarde", status, ref }]);
    await enviarAvisos(new Date(AHORA() + PLAZO_WHATSAPP_MS + 60_000));
    expect(correos()).toHaveLength(van);
  });

  describe("quien contesta al WhatsApp de soporte no es un paciente", () => {
    const entra = (texto: string, mas: Record<string, unknown> = {}) =>
      processEvents([{ type: "message", eventKey: `wamid.in-${texto}-${Math.random()}`, from: "584141234567", intent: "unknown", ...mas }]);
    const entrantes = () => sql<{ action: string; needs_review: boolean }>("select action, needs_review from wa_inbound order by received_at");
    async function avisado() {
      encender();
      await preguntada();
      await enviarAvisos(new Date(AHORA()));
      llamadas.length = 0;
    }

    it("se le contesta una sola vez y no entra en «Respuestas por revisar»", async () => {
      await avisado();
      await entra("hola");
      await entra("me sale sin conexión");
      expect(llamadas).toEqual([expect.objectContaining({ to: "584141234567", type: "text", text: { body: SOLO_AVISOS } })]);
      expect(await entrantes()).toEqual([{ action: "soporte", needs_review: false }, { action: "soporte", needs_review: false }]);
    });

    it("apagado no cambia nada", async () => {
      await avisado();
      delete process.env.SUPPORT_WHATSAPP_ENABLED;
      await entra("hola");
      expect((await entrantes()).map((e) => e.action)).not.toContain("soporte");
      expect(llamadas).toHaveLength(0);
    });

    it("si ese teléfono es también de un paciente, solo lo que cita el aviso o no hay recordatorio reciente", async () => {
      await avisado();
      await sql("insert into patients (id, clinic_id, full_name, phone, created_by) select 'pac-doble', clinic_id, 'Paciente Doble', '0414-1234567', id from users where id=$1", [dentista.id]);
      await entra("cita citada", { contextWamid: "wamid.sop" });
      expect((await entrantes()).map((e) => e.action)).toEqual(["soporte"]);
      await entra("sin citar y sin recordatorio");
      expect((await entrantes()).map((e) => e.action)).toEqual(["soporte", "soporte"]);
      await sql("insert into wa_outbound (id, clinic_id, to_phone, kind, status, sent_at, wamid, appt_starts_at, template) select 'wao-1', clinic_id, '584141234567', 'r24', 'sent', now(), 'wamid.cita', now(), 'r24' from users where id=$1", [dentista.id]);
      await entra("con recordatorio reciente");
      await entra("citando el recordatorio", { contextWamid: "wamid.cita" });
      await entra("stop", { intent: "stop" });
      expect((await entrantes()).filter((e) => e.action === "soporte")).toHaveLength(2);
    });
  });
});

describe("horario de los recordatorios según el país del teléfono", () => {
  it("Bogotá va una hora detrás de Caracas", () => {
    const bogota = zonaDe("+573001234567");
    const vzla = zonaDe("+584141234567");
    const t = caracas("08:30"); // 07:30 en Bogotá
    expect([enHorario(t, vzla), enHorario(t, bogota)]).toEqual([true, false]);
    const [, hora] = cuando("falta_info", caracas("05:00"), false, bogota);
    expect(hora.toISOString()).toBe("2027-03-10T13:00:00.000Z"); // 8:00 en Bogotá
    expect(cuando("falta_info", caracas("05:00"), false, vzla)[1].toISOString()).toBe("2027-03-10T12:00:00.000Z");
    expect(enHorario(caracas("20:30"), bogota)).toBe(true);
  });
});

it("marcar leído no cambia la marca", async () => {
  const s = await solicitud();
  const { marca } = await vista("responder", s.numero, "Hola.");
  await marcarLeidas(dentista, s.chatId);
  expect((await vista("responder", s.numero, "Hola.")).marca).toBe(marca);
});

it.each(["no me deja llamar", "el botón de llamar no hace nada", "no puedo llamar al paciente"])("«%s»: lo resuelve la guía sin crear solicitud", async (texto) => {
  const { respuesta } = await sendMessage(dentista, null, texto);
  expect(respuesta).toContain("Copiar número");
  expect(respuesta).toContain("Chrome o Safari");
  expect(await sql("select 1 from support_tickets")).toEqual([]);
});
