import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { preguntarIA } from "@/lib/support/ai";
import { createTicket, nuevaAlAbrir, sendMessage } from "@/lib/support/chat";
import { bloques, enLineas, saludoConsulta, separadorConsulta, sinSaludo, unirPartes } from "@/lib/support/forma";
import { KB } from "@/lib/support/kb";
import { COMERCIAL } from "@/lib/support/kb-comercial";
import { kbIngreso } from "@/lib/support/kb-ingreso";
import { PREGUNTA_RESUELTO, REABIERTA } from "@/lib/support/textos";

const ia = vi.hoisted(() => ({ respuesta: "", pasos: [] as string[], pregunta: "" }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    static APIError = class extends Error {};
    messages = { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ entrada: ia.respuesta, pasos: ia.pasos, pregunta: ia.pregunta, escalar: false, motivo: "" }) }] }) };
  },
}));

describe("pasos en líneas", () => {
  it("el caso de Xavier: cada paso en su línea", () => {
    expect(enLineas("Vamos a revisarlo. 1. En «Caja» pulsa «Cobrar». 2. Elige el paciente. 3. Guarda. ¿Qué ves?")).toBe(
      "Vamos a revisarlo.\n1. En «Caja» pulsa «Cobrar».\n2. Elige el paciente.\n3. Guarda.\n¿Qué ves?",
    );
    expect(enLineas("1. Abre «Agenda». 2) Elige el día.")).toBe("1. Abre «Agenda».\n2) Elige el día.");
    expect(enLineas("Pasos:\n1. Uno.\n2. Dos.")).toBe("Pasos:\n1. Uno.\n2. Dos.");
  });
  it.each([
    "La cita es a las 10.30 y la otra a las 11.00 en punto.",
    "La consulta cuesta USD 1. Luego 2. Nada más.",
    "Son Bs. 1. Después 2. Fin.",
    "El máximo es 1. Si quieres más, escribe.",
    "Tienes hasta el día 2. Recuerda la hoja 3. Listo.",
  ])("no corta «%s»", (t) => expect(enLineas(t)).toBe(t));
  it("con un precio antes de la lista, corta solo la lista", () => {
    expect(enLineas("Cuesta USD 1. Haz esto: 1. Abre «Caja». 2. Cobra.")).toBe("Cuesta USD 1. Haz esto:\n1. Abre «Caja».\n2. Cobra.");
  });
});

describe("estructura", () => {
  it("el «3.» que era la pregunta no es un paso", () => {
    expect(bloques("Vamos a revisarlo. 1. En «Caja» pulsa «Cobrar». 2. Elige el paciente. 3. ¿Qué ves en la pantalla?")).toEqual([
      { texto: "Vamos a revisarlo." },
      { pasos: ["En «Caja» pulsa «Cobrar».", "Elige el paciente."], desde: 1 },
      { texto: "¿Qué ves en la pantalla?" },
    ]);
  });
  it("la pregunta o la nota pegadas al último paso van aparte", () => {
    expect(bloques("1. Abre «Caja». 2. Guarda. Si sigue igual, cuéntame qué ves: ¿la pantalla vacía o un error?")).toEqual([
      { pasos: ["Abre «Caja».", "Guarda."], desde: 1 },
      { texto: "Si sigue igual, cuéntame qué ves: ¿la pantalla vacía o un error?" },
    ]);
    expect(bloques("Vamos a revisarlo. ¿Qué ves?")).toEqual([{ texto: "Vamos a revisarlo." }, { texto: "¿Qué ves?" }]);
    expect(bloques("1. Llama al Dr. Pérez hoy. 2. Escribe a la Dra. Ana.")).toEqual([{ pasos: ["Llama al Dr. Pérez hoy.", "Escribe a la Dra. Ana."], desde: 1 }]);
  });
  it("las partes de la IA: como mucho 3 pasos, sin número doble; si llegan pegadas se separan", () => {
    expect(unirPartes({ entrada: "Vamos.", pasos: ["1. Uno.", "Dos\nlargo.", "Tres.", "Cuatro."], pregunta: "¿Qué ves?" })).toBe("Vamos.\n1. Uno.\n2. Dos largo.\n3. Tres.\n¿Qué ves?");
    expect(unirPartes({ entrada: "Vamos. 1. Uno. 2. Dos. ¿Qué ves?", pasos: [], pregunta: "" })).toBe("Vamos.\n1. Uno.\n2. Dos.\n¿Qué ves?");
    expect(unirPartes({ entrada: "Sí, se puede." })).toBe("Sí, se puede.");
  });
  it("la guía local (con y sin correo) no pasa de 3 pasos, cada uno de una frase", () => {
    for (const e of [...KB, ...kbIngreso(true), ...kbIngreso(false), ...COMERCIAL]) {
      for (const b of bloques(e.respuesta)) {
        if (!("pasos" in b)) continue;
        expect(b.pasos.length, e.id).toBeLessThanOrEqual(3);
        for (const p of b.pasos) expect(p, e.id).not.toMatch(/[.!?]\s+[\p{Lu}¿¡]/u);
      }
    }
  });
});

describe("saludo", () => {
  it.each([
    ["2026-12-24T09:00:00Z", "Buenos días"], // 05:00 en Caracas
    ["2026-12-24T15:59:00Z", "Buenos días"],
    ["2026-12-24T16:00:00Z", "Buenas tardes"],
    ["2026-12-24T23:00:00Z", "Buenas noches"], // 19:00
    ["2026-12-24T08:59:00Z", "Buenas noches"],
  ])("%s → %s, con la hora del consultorio", (iso, parte) => {
    expect(saludoConsulta("Dra. Ana", new Date(iso))).toBe(`${parte}, Dra. Ana. Con gusto te ayudo.`);
  });
  it("sin nombre no queda una coma suelta", () => expect(saludoConsulta("", new Date("2026-12-24T16:00:00Z"))).toBe("Buenas tardes. Con gusto te ayudo."));
  it("separador de hoy y de otro día", () => {
    const hora = new Date("2026-12-24T15:24:00Z");
    expect(separadorConsulta(hora, new Date("2026-12-24T20:00:00Z"))).toBe("Nueva consulta · hoy 11:24");
    expect(separadorConsulta(hora, new Date("2026-12-26T20:00:00Z"))).toBe("Nueva consulta · 24/12 11:24");
  });
  it.each([
    ["Hola. Vamos a revisarlo.", "Vamos a revisarlo."],
    ["¡Hola! 👋 Claro que sí.", "Claro que sí."],
    ["¡Hola, Xavier! Mira la fecha.", "Mira la fecha."],
    ["Buenas tardes, Dra. Ana. Abre «Caja».", "Abre «Caja»."],
    ["Hola, vamos a revisarlo.", "Vamos a revisarlo."],
    ["Buenas, abre «Agenda».", "Abre «Agenda»."],
  ])("quita el saludo de la IA: %s", (antes, despues) => expect(sinSaludo(antes)).toBe(despues));
  it.each(["Buenas noticias: ya está.", "Vamos a revisarlo.", "Para saludos en WhatsApp, abre «Ajustes»."])("no toca «%s»", (t) => expect(sinSaludo(t)).toBe(t));
});

describe("consulta nueva", () => {
  let user: User;
  let chat = "";
  const decir = (texto: string) => sendMessage(user, chat || null, texto).then((r) => ((chat = r.chatId), r));
  /** Pasa el tiempo: envejece los mensajes y el ingreso a la vez (si no, parecería otro ingreso). */
  const envejecer = async (minutos: number) => {
    await sql("update support_messages set created_at = created_at - make_interval(mins => $1)", [minutos]);
    await sql("update sessions set created_at = created_at - make_interval(mins => $1)", [minutos]);
    user = { ...user, ingreso: new Date(new Date(user.ingreso!).getTime() - minutos * 60_000) };
  };
  const estado = (e: string) => sql(`update support_tickets set status=$1, resolved_at=${e === "resuelto" ? "now()" : "null"}`, [e]);

  beforeAll(async () => {
    process.env.DATA_DIR = "memory";
    delete process.env.DEMO_MODE;
    delete process.env.DATABASE_URL;
    delete process.env.SUPPORT_AI_ENABLED;
    await setupClinic("Consultorio Saludo", "", { fullName: "Dra. Ana Prueba", username: "saludo", password: "clave-de-prueba-1" });
    user = (await userBySession(await login("saludo", "clave-de-prueba-1")))!;
    expect(user.ingreso).toBeTruthy();
  }, 60_000);
  afterAll(async () => {
    delete process.env.SUPPORT_AI_ENABLED;
    delete process.env.ANTHROPIC_API_KEY;
    await closeDb();
  });

  it("la primera de una conversación vacía no: ya está la bienvenida", async () => {
    expect((await decir("hola, tengo un problema con el cobro")).nueva).toBeUndefined();
    expect((await decir("no me deja cobrar")).nueva).toBeUndefined();
  });

  it("tras 30 minutos, una vez; dos consultas el mismo día", async () => {
    await envejecer(29);
    expect((await decir("¿cómo agendo una cita?")).nueva).toBeUndefined();
    await envejecer(31);
    expect(await nuevaAlAbrir(user, chat)).toBe(true);
    expect((await decir("¿cómo agendo una cita?")).nueva).toBe(true);
    expect((await decir("¿y cómo la cancelo?")).nueva).toBeUndefined();
    expect(await nuevaAlAbrir(user, chat)).toBe(false);
    await envejecer(120);
    expect((await decir("¿cómo cargo un gasto?")).nueva).toBe(true);
  });

  it("en otro ingreso", async () => {
    await envejecer(1);
    user = (await userBySession(await login("saludo", "clave-de-prueba-1")))!;
    expect(await nuevaAlAbrir(user, chat)).toBe(true);
    expect((await decir("¿cómo cargo un gasto?")).nueva).toBe(true);
    expect((await decir("gracias")).nueva).toBeUndefined();
  });

  it("si saluda y no hay solicitud abierta; dos «hola» seguidos saludan una vez", async () => {
    expect((await decir("Buenas tardes, una duda")).nueva).toBe(true);
    expect((await decir("hola")).nueva).toBeUndefined();
  });

  it("conversación ajena: nada", async () => {
    await envejecer(60);
    expect(await nuevaAlAbrir({ ...user, id: "usr_otro" }, chat)).toBe(false);
  });

  it("con una solicitud en curso, al escribir no empieza otra consulta (al abrir sí se saluda); tras cerrarla, sí", async () => {
    await createTicket(user, { chatId: chat, categoria: "otro", resumen: "Prueba" });
    for (const e of ["abierto", "espera_cliente", "en_curso"]) {
      await estado(e);
      await envejecer(60);
      expect(await nuevaAlAbrir(user, chat)).toBe(true);
      expect((await decir("hola")).nueva).toBeUndefined();
    }
    await estado("resuelto");
    expect(await nuevaAlAbrir(user, chat)).toBe(true);
    expect((await decir("¿cómo hago un respaldo?")).nueva).toBe(true);
  });

  it("«sigue igual» justo después de cerrar la reabre sin saludar", async () => {
    await estado("en_curso");
    await sql("insert into support_messages (id, chat_id, role, body) values ('sm-p',$1,'ayuda',$2)", [chat, `Ya lo arreglé. ${PREGUNTA_RESUELTO}`]);
    expect((await decir("sí, ya funciona")).respuesta).toMatch(/^¡Qué bueno que ya quedó, .+! ¿Cierro tu solicitud n\.º [\w-]+\?$/);
    expect((await decir("sí")).respuesta).toMatch(/^Listo, quedó cerrada\. Gracias por escribirnos, .+\. ¡Que tengas .+! Aquí estamos cuando nos necesites\.$/);
    const r = await decir("sigue igual");
    expect(r.respuesta).toBe(REABIERTA);
    expect(r.nueva).toBeUndefined();
  });

  it("el saludo de la IA se quita en el servidor", async () => {
    process.env.SUPPORT_AI_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "prueba";
    ia.respuesta = "Hola. Vamos a revisarlo. 1. En «Caja» pulsa «Cobrar». 2. Elige el paciente.";
    ia.pasos = [];
    expect((await preguntarIA([{ role: "usuario", body: "hola" }]))!.respuesta.startsWith("Vamos a revisarlo.")).toBe(true);
    ia.respuesta = "¡Hola!";
    expect(await preguntarIA([{ role: "usuario", body: "hola" }])).toBeNull();
  });
});
