import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addAssistant, login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { canalDe, cuando, enHorario, enviarAvisos, PLANTILLAS_SOPORTE } from "@/lib/support/avisos";
import { marcarLeidas, respuestasDelEquipo, sendMessage } from "@/lib/support/chat";
import { atender as mesa } from "@/lib/support/mesa";

/** Como la herramienta: confirmar es enviar con la marca de la vista previa. */
async function atender(p: Parameters<typeof mesa>[0]) {
  if (p.confirmar !== true || p.marca !== undefined) return mesa(p);
  const vista = await mesa({ ...p, confirmar: false });
  return vista.error !== undefined ? vista : mesa({ ...p, marca: vista.marca });
}
import { DUDA_CASO, REPREGUNTA, tomada } from "@/lib/support/textos";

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

type Correo = { to: string[]; subject: string; text: string };
const correos = () => readFileSync(buzon, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Correo);
const entrar = async (u: string) => (await userBySession(await login(u, clave)))!;
const min = (desde: Date, minutos: number) => new Date(desde.getTime() + minutos * 60_000);
/** Hora de Caracas (UTC-4) del 10 de marzo de 2027 más «dia». */
const caracas = (hhmm: string, dia = 0) => new Date(Date.parse(`2027-03-10T${hhmm}:00-04:00`) + dia * 86_400_000);

async function solicitud(user: User = dentista, texto = "la caja no abre") {
  const { chatId } = await sendMessage(user, null, texto);
  await sendMessage(user, chatId, "quiero soporte avanzado");
  await sendMessage(user, chatId, "envíalo");
  const [t] = await sql<{ id: string; numero: string }>("select id, numero from support_tickets where chat_id=$1", [chatId]);
  return { chatId, id: t.id, numero: t.numero };
}
const ticket = async (id: string) => (await sql<{ status: string; etapa: string | null; summary: string; pausa_at: unknown }>("select status, etapa, summary, pausa_at from support_tickets where id=$1", [id]))[0];
const avisos = () => sql<{ paso: number; canal: string; ok: boolean }>("select paso, canal, ok from support_avisos order by at, paso");
/** La pregunta de soporte, como si se hubiera hecho a esa hora. */
async function preguntar(numero: string, cuandoFue: Date, texto = "¿Qué dice el mensaje?") {
  await atender({ accion: "pedir", numero, texto, confirmar: true });
  await sql("update support_messages set created_at=$1 where avisar='falta_info'", [cuandoFue.toISOString()]);
}
const leer = (chatId: string) => marcarLeidas(dentista, chatId);
/** El cliente lleva un minuto sin escribir (todo se corre igual: el orden no cambia). */
const callado = () => sql("update support_messages set created_at = created_at - interval '1 minute'");

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ronda5-"));
  buzon = path.join(dir, "buzon.jsonl");
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.SUPPORT_AI_ENABLED;
  process.env.RESET_EMAIL_ENABLED = "true";
  await setupClinic("Consultorio Cinco", "", { fullName: "Carla Rivas", username: "carla", password: clave });
  dentista = await entrar("carla");
  await addAssistant(dentista, { fullName: "Asis Cinco", username: "asis", password: clave });
  await sql("update users set must_change=false where username='asis'"); // ya cambió la inicial
  asistente = await entrar("asis");
}, 60_000);

beforeEach(async () => {
  writeFileSync(buzon, "");
  process.env.RESET_EMAIL_OUTBOX = buzon;
  await sql("delete from support_messages");
  await sql("delete from support_tickets");
  await sql("delete from support_chats");
  await sql("delete from email_hits");
  await sql("update users set email='carla@ejemplo.test' where id=$1", [dentista.id]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const v of ["SUPPORT_WHATSAPP_ENABLED", "WHATSAPP_ENABLED", "WHATSAPP_MODE", "WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID", "RESET_EMAIL_DAILY_LIMIT"]) delete process.env[v];
});

afterAll(async () => {
  delete process.env.RESET_EMAIL_ENABLED;
  delete process.env.RESET_EMAIL_OUTBOX;
  await closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("el cliente sabe en qué va", () => {
  it("pide soporte sin detalle y luego «envíalo»: queda registrada sin pasar por la IA", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    const { chatId } = await sendMessage(dentista, null, "quiero soporte avanzado");
    expect((await sendMessage(dentista, chatId, "envíalo")).respuesta).toContain("¡Listo!");
    expect(crear).not.toHaveBeenCalled();
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("registro, estado fijo y «¿cómo va mi caso?» sin que nadie lo haya tomado", async () => {
    const { chatId } = await sendMessage(dentista, null, "la caja no abre");
    await sendMessage(dentista, chatId, "quiero soporte avanzado");
    const r = await sendMessage(dentista, chatId, "envíalo");
    expect(r.respuesta).toMatch(/^¡Listo! Recibimos tu solicitud n\.º \d{8}-\d+\. Te responderemos en menos de lo que sacas una muela 🦷$/);
    expect((await respuestasDelEquipo(dentista)).caso).toMatchObject({ estado: "Recibida", abierto: true });
    const va = (await sendMessage(dentista, chatId, "¿cómo va mi caso?")).respuesta;
    expect(va).toContain("recibida");
    expect(va).toContain("Todavía no la he empezado a revisar.");
    expect(va).not.toContain("En revisión");
    // No hay mensajes automáticos: pasen las horas que pasen, en el chat no aparece nada nuevo.
    const antes = await sql("select 1 from support_messages");
    await respuestasDelEquipo(dentista);
    await enviarAvisos(caracas("23:00", 3));
    expect(await sql("select 1 from support_messages")).toHaveLength(antes.length);
    expect(correos()).toHaveLength(0);
  });

  it.each([
    ["con correo confirmado", "carla@ejemplo.test", "apenas tenga la información te aviso por correo."],
    ["sin correo", null, "te aviso aquí mismo, en el botón de Soporte. Si quieres que te avise por correo, regístralo en «Ajustes» → «Mi cuenta»."],
  ])("«tomar» %s dice solo el canal que de verdad se usará, una vez y sin enviar nada", async (_, email, frase) => {
    await sql("update users set email=$2 where id=$1", [dentista.id, email]);
    const s = await solicitud();
    expect(await atender({ accion: "tomar", numero: s.numero })).toMatchObject({ etapa: "En revisión" });
    await atender({ accion: "tomar", numero: s.numero });
    const mios = (await respuestasDelEquipo(dentista)).mensajes.filter((m) => m.de === "equipo");
    expect(mios).toHaveLength(1);
    expect(mios[0].texto).toContain("No te preocupes, nuestro equipo de soporte avanzado ya está trabajando en tu problema. No hace falta que esperes en el chat");
    expect(mios[0].texto).toContain(frase);
    await enviarAvisos(caracas("12:00", 400));
    expect(correos()).toHaveLength(0);
  });

  it("sin correo en la app no se ofrece ni se promete", async () => {
    delete process.env.RESET_EMAIL_ENABLED;
    expect(await canalDe(dentista.id)).toBeNull();
    expect(tomada(null, false)).not.toContain("correo");
    process.env.RESET_EMAIL_ENABLED = "true";
  });

  it("los avances no cambian el turno, mueven la etapa y no avisan por fuera", async () => {
    const s = await solicitud();
    expect(await atender({ accion: "avance", numero: s.numero, texto: "Era la impresora.", etapa: "causa" })).toMatchObject({ enviado: false });
    expect((await ticket(s.id)).etapa).toBeNull();
    for (const [etapa, estado] of [["causa", "Causa encontrada"], ["probando", "Probando la solución"], ["lista", "Lista para publicar"]]) {
      await atender({ accion: "avance", numero: s.numero, texto: `Novedad ${etapa}`, etapa, confirmar: true });
      expect((await respuestasDelEquipo(dentista)).caso!.estado).toBe(estado);
    }
    expect((await ticket(s.id)).status).toBe("abierto");
    expect(await atender({ accion: "avance", numero: s.numero, texto: "x", etapa: "inventada", confirmar: true })).toHaveProperty("error");
    await enviarAvisos(caracas("12:00", 400));
    expect(correos()).toHaveLength(0);
  });

  it("tras una solución, otra pregunta no reabre; ante la duda, se pregunta", async () => {
    const s = await solicitud();
    await atender({ accion: "responder", numero: s.numero, texto: "Recarga la página.", confirmar: true });
    await sendMessage(dentista, s.chatId, "¿cómo agendo una cita?");
    expect((await ticket(s.id)).status).toBe("en_curso");
    const duda = (await sendMessage(dentista, s.chatId, "ahora el reporte sale raro")).respuesta;
    expect(duda).toBe(DUDA_CASO);
    await sendMessage(dentista, s.chatId, "es otra cosa");
    expect((await ticket(s.id)).status).toBe("en_curso");
  });
});

describe("respuesta a medias (caso real de la demo)", () => {
  const PREGUNTA = "¿la Agenda sale vacía, muestra un mensaje de error o solo faltan algunos pacientes? ¿Te pasa en todos los días o en uno solo?";
  const REPREGUNTA_CORTA = "¿Y sale vacía o te muestra algún mensaje? ¿Te pasa todos los días?";
  const conIA = (...faltas: string[]) => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "clave-ficticia";
    crear.mockReset();
    for (const falta of faltas) crear.mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ tipo: falta ? "a_medias" : "contesta", falta }) }] });
  };
  afterEach(() => {
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("una sola repregunta por lo que falta; después pasa lo que haya y queda anotado", async () => {
    const s = await solicitud(dentista, "en la agenda no salen los pacientes");
    await atender({ accion: "pedir", numero: s.numero, texto: PREGUNTA, confirmar: true });
    conIA(REPREGUNTA_CORTA, "¿Te pasa todos los días?");
    expect((await sendMessage(dentista, s.chatId, "en todos los pacientes")).respuesta).toBe(`${REPREGUNTA}\n${REPREGUNTA_CORTA}`);
    expect((await ticket(s.id)).status).toBe("espera_cliente");
    // Preguntar en qué va no habilita una segunda repregunta.
    await sendMessage(dentista, s.chatId, "¿cómo va mi caso?");
    const r = (await sendMessage(dentista, s.chatId, "sale vacía")).respuesta;
    expect(r).not.toContain(REPREGUNTA);
    expect(JSON.stringify(crear.mock.calls.at(-1))).toContain("en todos los pacientes"); // juzga todo lo dicho
    const t = await ticket(s.id);
    expect(t.status).toBe("abierto");
    expect(t.summary).toContain("Sin contestar: ¿Te pasa todos los días?");
  });

  it("contestado del todo: sin marca; sin ganas de contestar: queda anotado", async () => {
    const s = await solicitud();
    await atender({ accion: "pedir", numero: s.numero, texto: "¿Qué ves?", confirmar: true });
    conIA("");
    await sendMessage(dentista, s.chatId, "un cuadro gris");
    expect((await ticket(s.id)).summary).not.toContain("Sin contestar");
    await atender({ accion: "pedir", numero: s.numero, texto: "¿En qué equipo?", confirmar: true });
    await sendMessage(dentista, s.chatId, "no quiero contestar más");
    expect((await ticket(s.id)).summary).toContain("Sin contestar: ¿En qué equipo?");
  });

  it("si la IA devuelve algo que no son preguntas, se repite la de soporte", async () => {
    const s = await solicitud();
    await atender({ accion: "pedir", numero: s.numero, texto: PREGUNTA, confirmar: true });
    conIA("Ya lo arreglamos, entra en http://ejemplo.test");
    expect((await sendMessage(dentista, s.chatId, "en todos los pacientes")).respuesta).toBe(`${REPREGUNTA}\n${PREGUNTA}`);
  });

  it("«pedir» avisa en la vista previa si lleva más de una pregunta", async () => {
    const s = await solicitud();
    expect(await atender({ accion: "pedir", numero: s.numero, texto: PREGUNTA })).toMatchObject({ enviado: false, cuidado: "El texto lleva 2 preguntas: conviene mandar de a una." });
    expect(await atender({ accion: "pedir", numero: s.numero, texto: "¿Sale vacía o con error?" })).not.toHaveProperty("cuidado");
    expect(await atender({ accion: "responder", numero: s.numero, texto: "¿Probaste? ¿Seguro?" })).not.toHaveProperty("cuidado");
  });
});

describe("aviso de respuesta lista", () => {
  it("a los 2 minutos, solo si no se leyó; sin el texto del caso ni enlaces", async () => {
    const s = await solicitud(dentista, "la caja de María Pérez no abre");
    await atender({ accion: "responder", numero: s.numero, texto: "Cierra la caja de ayer.", confirmar: true });
    expect(await enviarAvisos(new Date())).toBe(0);
    expect(await enviarAvisos(min(new Date(), 3))).toBe(1);
    await enviarAvisos(min(new Date(), 90));
    expect(correos()).toEqual([expect.objectContaining({ to: ["carla@ejemplo.test"], subject: `Respuesta a tu solicitud ${s.numero}`, text: expect.stringContaining(`Ya tenemos una respuesta a tu solicitud de soporte n.º ${s.numero}. Puedes verla en Citadent, en la opción Soporte 24/7.`) })]);
  });

  it("leída antes en cualquier pestaña: no sale; resuelta sin leer: sí", async () => {
    const s = await solicitud();
    await atender({ accion: "responder", numero: s.numero, texto: "Recarga.", confirmar: true });
    await Promise.all([leer(s.chatId), leer(s.chatId)]);
    expect(await enviarAvisos(min(new Date(), 3))).toBe(0);
    await atender({ accion: "cerrar", numero: s.numero });
    expect(await enviarAvisos(min(new Date(), 3))).toBe(1);
  });

  it("varias vueltas o instancias a la vez no lo repiten", async () => {
    const s = await solicitud();
    await atender({ accion: "responder", numero: s.numero, texto: "Recarga.", confirmar: true });
    const despues = min(new Date(), 3);
    await Promise.all([enviarAvisos(despues), enviarAvisos(despues), enviarAvisos(despues)]);
    expect(correos()).toHaveLength(1);
  });

  it("los avisos dejan libre una reserva del tope diario para recuperar contraseñas", async () => {
    process.env.RESET_EMAIL_DAILY_LIMIT = "31"; // 30 reservados: queda uno para avisos
    const s = await solicitud();
    await atender({ accion: "responder", numero: s.numero, texto: "Uno.", confirmar: true });
    expect(await enviarAvisos(min(new Date(), 3))).toBe(1);
    expect(await canalDe(dentista.id)).toBeNull();
    await atender({ accion: "responder", numero: s.numero, texto: "Dos.", confirmar: true });
    expect(await enviarAvisos(min(new Date(), 3))).toBe(0);
    expect(correos()).toHaveLength(1);
  });
});

describe("recordatorios de «falta un dato»", () => {
  it("horario 8:00 a 20:00 de Caracas, no el del servidor", () => {
    expect([enHorario(new Date("2027-03-10T11:59:00Z")), enHorario(new Date("2027-03-10T12:00:00Z")), enHorario(new Date("2027-03-10T23:59:00Z")), enHorario(new Date("2027-03-11T00:00:00Z"))]).toEqual([false, true, true, false]);
  });

  it.each([
    ["10:00", false, [caracas("10:02"), caracas("11:00"), caracas("10:00", 1)]],
    ["10:00", true, [caracas("10:15"), caracas("11:00"), caracas("10:00", 1)]],
    ["19:30", false, [caracas("19:32"), caracas("08:00", 1), caracas("19:30", 1)]],
    ["22:00", false, [caracas("22:02"), caracas("08:00", 1), caracas("08:00", 2)]],
    ["03:00", false, [caracas("03:02"), caracas("08:00"), caracas("08:00", 1)]],
  ])("preguntado a las %s (leído: %s)", (hora, leido, esperado) => {
    expect(cuando("falta_info", caracas(hora), leido)).toEqual(esperado);
  });

  it("tres como mucho, y después queda en pausa sin cerrarse ni avisar a soporte", async () => {
    const s = await solicitud();
    await preguntar(s.numero, caracas("10:00"));
    for (const [cuandoEs, van] of [[caracas("10:01"), 0], [caracas("10:02"), 1], [caracas("10:40"), 1], [caracas("11:00"), 2], [caracas("23:00"), 2], [caracas("09:59", 1), 2], [caracas("10:00", 1), 3], [caracas("12:00", 9), 3]] as const) {
      await enviarAvisos(cuandoEs);
      await enviarAvisos(cuandoEs); // reinicio de la app: la misma vuelta no repite
      expect(correos()).toHaveLength(van);
    }
    expect(correos()[0]).toMatchObject({
      subject: `Nos falta un dato para tu solicitud ${s.numero}`,
      text: expect.stringContaining(`Para seguir con tu solicitud n.º ${s.numero} necesitamos que nos respondas una pregunta en Soporte 24/7.`),
    });
    expect(JSON.stringify(correos())).not.toContain("Qué dice");
    expect(await ticket(s.id)).toMatchObject({ status: "espera_cliente", pausa_at: expect.anything() });
    expect(await atender({ accion: "esperando" })).toEqual({ esperando: [] });
    const [fila] = (await atender({ accion: "listar" })).solicitudes as { estado: string; avisos: string[] }[];
    expect(fila.estado).toBe("en pausa, esperando al cliente");
    expect(fila.avisos).toEqual(["correo 10/3, 10:02", "correo 10/3, 11:00", "correo 11/3, 10:00"]);
    expect(JSON.stringify(fila)).not.toContain("ejemplo.test");

    // Contesta en pausa: vuelve a soporte y ahora sí se le avisa.
    await sendMessage(dentista, s.chatId, "dice sin conexión");
    expect((await ticket(s.id)).status).toBe("abierto");
    await callado();
    expect((await atender({ accion: "esperando" })).esperando).toHaveLength(1);
  });

  it("leído sin contestar: el primero a los 15 minutos", async () => {
    const s = await solicitud();
    await preguntar(s.numero, caracas("10:00"));
    await leer(s.chatId);
    await enviarAvisos(caracas("10:14"));
    expect(correos()).toHaveLength(0);
    await enviarAvisos(caracas("10:15"));
    expect(correos()).toHaveLength(1);
  });

  it("de noche el primero sale, los recordatorios esperan a las 8:00 y juntos son uno solo", async () => {
    const s = await solicitud();
    await preguntar(s.numero, caracas("22:00"));
    await enviarAvisos(caracas("22:02"));
    await enviarAvisos(caracas("23:30"));
    await enviarAvisos(caracas("07:59", 1));
    expect(correos()).toHaveLength(1);
    await enviarAvisos(caracas("08:00", 1));
    expect(correos()).toHaveLength(2);
    // La app estuvo apagada dos días: sale el último, no una ráfaga.
    await preguntar(s.numero, caracas("10:00", 2), "¿Y en otro equipo?");
    await enviarAvisos(caracas("12:00", 5));
    expect(correos()).toHaveLength(3);
  });

  it.each(["contesta", "se cierra"])("si %s entre avisos, no hay más", async (que) => {
    const s = await solicitud();
    await preguntar(s.numero, caracas("10:00"));
    await enviarAvisos(caracas("10:02"));
    if (que === "contesta") await sendMessage(dentista, s.chatId, "dice sin conexión");
    else await atender({ accion: "cerrar", numero: s.numero });
    await leer(s.chatId);
    await enviarAvisos(caracas("11:00"));
    await enviarAvisos(caracas("10:00", 1));
    expect(correos()).toHaveLength(1);
    expect((await ticket(s.id)).pausa_at).toBeNull();
  });

  it("si el envío falla queda anotado, sigue el calendario y no se repite el mismo", async () => {
    const s = await solicitud();
    await preguntar(s.numero, caracas("10:00"));
    process.env.RESET_EMAIL_OUTBOX = dir; // una carpeta: el envío falla
    await enviarAvisos(caracas("10:02"));
    await enviarAvisos(caracas("10:03"));
    expect(await avisos()).toEqual([{ paso: 1, canal: "correo", ok: false }]);
    await enviarAvisos(caracas("10:04")); // un solo reintento
    await enviarAvisos(caracas("10:30"));
    expect(await avisos()).toEqual([{ paso: 1, canal: "correo", ok: false }]);
    const [fila] = (await atender({ accion: "listar" })).solicitudes as { avisos: string[] }[];
    expect(fila.avisos[0]).toContain("correo falló");
    process.env.RESET_EMAIL_OUTBOX = buzon;
    await enviarAvisos(caracas("11:00"));
    expect(correos()).toHaveLength(1);
  });

  it("sin correo confirmado queda «sin canal» y la asistente tampoco recibe nada ajeno", async () => {
    const s = await solicitud(asistente);
    await preguntar(s.numero, caracas("10:00"));
    await enviarAvisos(caracas("10:02"));
    expect(correos()).toHaveLength(0);
    expect(await avisos()).toEqual([{ paso: 1, canal: "ninguno", ok: false }]);
  });
});

describe("WhatsApp: previsto y apagado", () => {
  const llamadas: { url: string; cuerpo: Record<string, unknown> }[] = [];
  let falla = false;
  beforeEach(async () => {
    llamadas.length = 0;
    falla = false;
    vi.stubGlobal("fetch", async (url: string, o: { body: string }) => {
      llamadas.push({ url, cuerpo: JSON.parse(o.body) });
      return falla ? new Response(JSON.stringify({ error: { code: 132001 } }), { status: 400 }) : new Response(JSON.stringify({ messages: [{ id: "wamid.prueba" }] }));
    });
    await sql("update users set phone='+584141234567', wa_soporte_at=now() where id=$1", [dentista.id]);
  });
  const encender = () => Object.assign(process.env, { SUPPORT_WHATSAPP_ENABLED: "true", WHATSAPP_ENABLED: "true", WHATSAPP_MODE: "live", WHATSAPP_TOKEN: "ficticio", WHATSAPP_PHONE_ID: "1" });
  async function ronda() {
    const s = await solicitud();
    await preguntar(s.numero, caracas("10:00"));
    await enviarAvisos(caracas("10:02"));
    return s;
  }

  it("apagado, en simulación o sin consentimiento sale por correo y no se llama a Meta", async () => {
    await ronda();
    encender();
    process.env.WHATSAPP_MODE = "dryrun";
    expect(await canalDe(dentista.id)).toBe("correo");
    process.env.WHATSAPP_MODE = "live";
    await sql("update users set wa_soporte_at=null where id=$1", [dentista.id]);
    expect(await canalDe(dentista.id)).toBe("correo");
    expect(llamadas).toHaveLength(0);
    expect(correos()).toHaveLength(1);
  });

  it("activo y aceptado: la plantilla con nombre y n.º, y no además correo", async () => {
    encender();
    const s = await ronda();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0].cuerpo).toMatchObject({ to: "584141234567", template: { name: "soporte_falta_info", components: [{ type: "body", parameters: [{ text: "Carla" }, { text: s.numero }] }] } });
    expect(correos()).toHaveLength(0);
    expect(PLANTILLAS_SOPORTE.respuesta.name).toBe("soporte_respuesta");
  });

  it.each([["falta_info", "soporte_falta_info", "es"], ["respuesta", "soporte_respuesta", "es_CO"]] as const)(
    "%s: el cuerpo que se envía lleva el idioma de su plantilla, aunque WHATSAPP_TEMPLATE_LANG diga otro",
    async (tipo, name, code) => {
      encender();
      vi.stubEnv("WHATSAPP_TEMPLATE_LANG", "en_US");
      const s = await solicitud();
      if (tipo === "falta_info") await preguntar(s.numero, caracas("10:00"));
      else {
        await atender({ accion: "responder", numero: s.numero, texto: "Recarga la página.", confirmar: true });
        await sql("update support_messages set created_at=$1 where avisar='respuesta'", [caracas("10:00").toISOString()]);
      }
      await enviarAvisos(caracas("10:02"));
      expect(llamadas).toHaveLength(1);
      expect(llamadas[0].cuerpo).toEqual({
        messaging_product: "whatsapp", to: "584141234567", type: "template",
        template: { name, language: { code }, components: [{ type: "body", parameters: [{ type: "text", text: "Carla" }, { type: "text", text: s.numero }] }] },
        biz_opaque_callback_data: expect.any(String),
      });
      vi.unstubAllEnvs();
    },
  );

  it("si WhatsApp falla, correo", async () => {
    encender();
    falla = true;
    await ronda();
    expect(llamadas).toHaveLength(1);
    expect(correos()).toHaveLength(1);
    expect(await avisos()).toEqual([{ paso: 1, canal: "correo", ok: true }]);
  });
});
