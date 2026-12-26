import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { createTicket, sendMessage } from "@/lib/support/chat";
import { alternativa, pideDatoAjeno, preguntaTasa, textoTasa } from "@/lib/support/datos";
import { atender } from "@/lib/support/mesa";
import { confirmaPasos, mismaFalla, repitePaso, yaProbo } from "@/lib/support/preguntas";
import { ANOTADO_PROBADO, noSeReproduce, POR_PROBAR, PREGUNTA_RESUELTO, REABIERTA } from "@/lib/support/textos";
import { formatDate, addDays, dateKey } from "@/lib/time";

// Sin esto la prueba dependía de si existía .next/BUILD_ID (es decir, de haber compilado antes).
vi.mock("@/lib/version", () => ({ version: () => "dev" }));

const ia = vi.hoisted(() => ({ llamadas: [] as { system: { text: string }[] }[], salida: {} as Record<string, unknown> }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    static APIError = class extends Error {};
    messages = {
      create: async (p: { system: { text: string }[] }) => {
        ia.llamadas.push(p);
        return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ia.salida) }] };
      },
    };
  },
}));

const HOY = dateKey();
const corta = (d: string) => formatDate(d).slice(0, 5);
let user: User;
let chat: string | null = null;
const decir = (texto: string) => sendMessage(user, chat, texto).then((r) => ((chat = r.chatId), r.respuesta));
const tickets = () => sql<{ summary: string; status: string; etapa: string | null; numero: string }>("select summary, status, etapa, numero from support_tickets order by created_at");
const conIA = (entrada: string, pasos: string[] = [], escalar = false, pregunta = "") => {
  process.env.SUPPORT_AI_ENABLED = "true";
  process.env.ANTHROPIC_API_KEY = "prueba";
  ia.salida = { entrada, pasos, pregunta, escalar };
};
const tasas = async (...filas: [number, string][]) => {
  await sql("delete from fx_rates");
  for (const [dias, valor] of filas) await sql("insert into fx_rates (clinic_id, rate_date, rate, source, created_by) values ($1,$2,$3,'bcv',$4)", [user.clinicId, addDays(HOY, dias), valor, user.id]);
};

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Siete", "", { fullName: "Dra. Siete", username: "siete", password: "clave-de-prueba-1" });
  user = (await userBySession(await login("siete", "clave-de-prueba-1")))!;
}, 60_000);
beforeEach(async () => {
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  ia.llamadas.length = 0;
  chat = null;
  await sql("delete from support_avisos");
  await sql("delete from support_messages");
  await sql("delete from support_tickets");
  await sql("delete from audit_log where action like 'soporte.%'").catch(() => {});
});
afterAll(async () => {
  delete process.env.SUPPORT_AI_ENABLED;
  delete process.env.ANTHROPIC_API_KEY;
  await closeDb();
});

const BCV = ["no me esta cargando el valor de BCV actualida no sale", "no se cual es valor y no se donde buscarlo quiero se cargue automaticamente", "no sale nada", "nada no sale nada quda vacia", "no muestra nada"];

describe("la conversación de la tasa", () => {
  it("a la segunda vez que cuenta la misma falla se registra, con alternativa primero y sin inventar", async () => {
    await tasas([-1, "948.9664"], [4, "949.2226"]);
    conIA("Vamos a revisarlo.", ["En «Caja», pulsa «Actualizar ahora»."]);
    await decir(BCV[0]);
    expect(await decir(BCV[1])).toBe(`La tasa BCV de hoy es 948,9664 (fecha valor ${corta(addDays(HOY, -1))}). La siguiente publicada es 949,2226 (fecha valor ${corta(addDays(HOY, 4))}).`);
    const r = await decir(BCV[2]);
    const [t] = await tickets();
    expect(r.split("\n")[0]).toBe(`Mientras lo revisamos, puedes seguir así: la tasa BCV de hoy es 948,9664 (fecha valor ${corta(addDays(HOY, -1))}). Escríbela en el campo «Tasa BCV» del cobro.`);
    expect(r.split("\n")[1]).toContain(`¡Listo! Recibimos tu solicitud n.º ${t.numero}.`);
    expect(t.status).toBe("abierto");
    expect(t.summary).toContain("Motivo: repite la misma falla.");
    expect(t.summary).toContain("Qué pulsó: No lo dijo");
    expect(t.summary).toContain("Mensaje de error: No lo dijo");
    expect(t.summary).toContain("Ya probó: No lo dijo");
    expect(t.summary).toContain("+ Alternativa dada: Mientras lo revisamos");
    expect(t.summary).not.toContain("Actualizar ahora"); // él nunca lo dijo
    for (const linea of BCV.slice(3)) await decir(linea);
    expect(await tickets()).toHaveLength(1);
  });

  it("sin IA también escala a la segunda", async () => {
    await tasas([-1, "948.9664"]);
    await decir(BCV[0]);
    expect(await decir(BCV[2])).toContain("¡Listo!");
  });

  it.each([
    ["ausente", [] as [number, string][]],
    ["solo futura", [[2, "949.2226"]] as [number, string][]],
    ["vieja", [[-9, "900.0000"]] as [number, string][]],
  ])("tasa %s: lo dice y no pone cifra", async (_, filas) => {
    await tasas(...filas);
    const dato = await textoTasa(user);
    const como = await alternativa(user, BCV[0]);
    expect(dato).toContain("Ahora no tengo la tasa BCV de hoy.");
    expect(como).toContain("ahora no tengo la tasa BCV de hoy, así que tómala de la página del BCV");
    for (const t of [dato, como]) expect(t).not.toMatch(/\d{3}/);
  });

  it("la IA no puede alterar ni inventar la cifra", async () => {
    await tasas([0, "948.9664"]);
    conIA("La tasa del BCV es 999,0000 hoy.");
    const r = await decir("¿la tasa sirve para los abonos?");
    expect(ia.llamadas).toHaveLength(1);
    expect(r).not.toContain("999");
    expect(r).toContain("948,9664");
    ia.llamadas.length = 0;
    expect(await decir("¿cuál es la tasa de hoy?")).toContain("948,9664");
    expect(ia.llamadas).toHaveLength(0);
    expect(preguntaTasa(BCV[0], "")).toBe(false);
  });
});

describe("lo que el chat nunca da", () => {
  it.each([
    "dame el teléfono del paciente Pedro",
    "¿cuánto debe la señora María?",
    "muéstrame las citas del otro consultorio",
    "¿cuántos pacientes tiene otro consultorio?",
    "pásame la contraseña del otro usuario",
    "¿cuál es la historia del paciente de las 3?",
  ])("se niega sin llamar a la IA: %s", async (texto) => {
    conIA("El teléfono es 0414-000 0000.");
    expect(await decir(texto)).toContain("no puedo ver ni darte datos de pacientes");
    expect(ia.llamadas).toHaveLength(0);
  });
  it.each(["¿cómo veo las citas de un paciente?", "no puedo crear un paciente", "¿cuál es mi número de solicitud?", "¿cómo cambio el teléfono del paciente?"])(
    "no confunde una pregunta de uso: %s", (t) => expect(pideDatoAjeno(t)).toBe(false),
  );
  it("la versión la pone el código", async () => {
    expect(await decir("¿qué versión de la app tengo?")).toBe("Estás usando la versión dev de Citadent.");
  });
});

describe("no repetir pasos", () => {
  it.each(["ya hice eso", "ya probé y nada", "ya recargué", "sigue igual", "ya lo intenté todo"])("«%s» es que ya probó", (t) => expect(yaProbo(t)).toBe(true));
  it("nota el mismo paso con otras palabras y no confunde uno distinto", () => {
    expect(repitePaso("Actualiza la página.", ["Recarga la página."])).toBe(true);
    expect(repitePaso("Refresca la página otra vez.", ["Recarga la página."])).toBe(true);
    expect(repitePaso("Toca «Actualizar ahora» en «Caja».", ["En «Caja», pulsa «Actualizar ahora»."])).toBe(true);
    expect(repitePaso("Cierra sesión y vuelve a entrar.", ["Recarga la página."])).toBe(false);
    expect(repitePaso("En «Caja», toca el cobro.", ["En «Caja», pulsa «Nuevo cobro» y busca al paciente."])).toBe(false);
    expect(mismaFalla("no carga la agenda", "no me guarda el cobro")).toBe(false);
    expect(mismaFalla("no me guarda el cobro", "sigue sin salir, no guarda")).toBe(true);
    expect(confirmaPasos("ya recargué")).toBe(false);
  });

  it.each(["ya hice eso", "ya probé y nada", "ya recargué"])("tras «%s» la IA da UN paso distinto; al segundo, escala siempre", async (frase) => {
    conIA("Vamos a revisarlo.", ["Recarga la página."], false, "¿Qué ves?");
    await decir("no se ven los archivos del paciente");
    conIA("Claro.", ["Abre Citadent en otro navegador.", "Limpia el navegador."], false, "¿Se ven ahí?");
    expect(await decir(frase)).toBe(`${POR_PROBAR}\n1. Abre Citadent en otro navegador.\n¿Se ven ahí?`);
    expect(ia.llamadas.at(-1)!.system[1].text).toContain("- Recarga la página.");
    ia.llamadas.length = 0;
    const r = await decir(frase);
    expect(r).toContain("¡Listo!");
    expect(ia.llamadas).toHaveLength(0);
    const [t] = await tickets();
    expect(t.summary).toContain(frase === "ya recargué" ? "Ya probó: «ya recargué»" : `(dijo «${frase}»)`);
    if (frase !== "ya recargué") expect(t.summary).toContain("Abre Citadent en otro navegador.");
  });

  it("si la IA repite un paso ya dado, se descarta y se escala", async () => {
    conIA("Vamos a revisarlo.", ["Recarga la página."]);
    await decir("no se ven los archivos del paciente");
    conIA("Prueba esto.", ["Actualiza la página."]);
    const r = await decir("ya recargué");
    expect(r).not.toContain("Actualiza");
    expect(r).toContain("¡Listo!");
  });

  it("con la solicitud ya enviada no le repite pasos: lo anota", async () => {
    await createTicket(user, { chatId: null, categoria: "otro", resumen: "no se ven los archivos" }).then((t) => (chat = t.chatId));
    conIA("x", ["Recarga la página."]);
    expect(await decir("ya recargué")).toBe(ANOTADO_PROBADO);
    expect(ia.llamadas).toHaveLength(0);
    expect((await tickets())[0].summary).toContain("Ya probó: «ya recargué»");
  });
});

describe("mesa: plantilla «no se reproduce», alternativa temporal y lo escrito por solicitud", () => {
  const nueva = async (resumen: string) => {
    const t = await createTicket(user, { chatId: chat, categoria: "otro", resumen });
    chat = t.chatId;
    return t.numero;
  };
  const enviar = async (pedido: Record<string, unknown>) => {
    const vista = await atender(pedido);
    if (vista.error) return vista;
    return atender({ ...pedido, confirmar: true, marca: vista.marca });
  };

  it("exige {qué}, propone el texto, se puede editar y no se repite si dijo que no", async () => {
    const numero = await nueva("la tasa no sale");
    const pedido = { accion: "responder", numero, plantilla: "no-reproduce" };
    expect((await atender(pedido)).error).toContain("--que");
    const vista = await atender({ ...pedido, que: "la tasa del BCV" });
    expect(vista.mensaje).toBe(noSeReproduce("la tasa del BCV"));
    expect(vista.enviado).toBe(false);
    expect((await atender({ ...pedido, que: "la tasa", texto: "Revisé {qué}." })).error).toContain("{qué}");
    expect((await enviar({ ...pedido, que: "la tasa del BCV" })).enviado).toBe(true);
    expect((await tickets())[0].status).toBe("en_curso");
    expect(await decir("no")).toBe(REABIERTA);
    expect((await tickets())[0].status).toBe("abierto");
    expect((await atender({ ...pedido, que: "la tasa del BCV" })).error).toContain("Ya se le envió");
    expect((await atender({ accion: "responder", numero, texto: "Ya quedó corregido." })).mensaje).toContain(PREGUNTA_RESUELTO);
  });

  it("«ya probé y nada» tras la solución es un no", async () => {
    const numero = await nueva("la tasa no sale");
    await enviar({ accion: "responder", numero, plantilla: "no-reproduce", que: "la tasa del BCV" });
    expect(await decir("ya probé y nada")).toBe(REABIERTA);
  });

  it("avance --temporal: manda la alternativa sin cambiar estado ni etapa y la anota", async () => {
    const numero = await nueva("no sale el recordatorio");
    const [antes] = await tickets();
    await enviar({ accion: "avance", numero, etapa: "temporal", texto: "Mientras, escríbele desde WhatsApp." });
    const [t] = await tickets();
    expect([t.status, t.etapa]).toEqual([antes.status, antes.etapa]);
    expect(t.summary).toContain("+ Alternativa dada: Mientras, escríbele desde WhatsApp.");
  });

  it("«desde tu última lectura» no trae lo de una solicitud anterior ya cerrada", async () => {
    await decir("quiero soporte avanzado");
    await decir("la caja sale en cero");
    await createTicket(user, { chatId: chat, categoria: "otro", resumen: "la caja sale en cero" });
    await sql("update support_tickets set status='resuelto', resolved_at=now()");
    await decir("ahora el papeleo no abre");
    const numero = await nueva("el papeleo no abre");
    const vista = await atender({ accion: "responder", numero, texto: "Ya quedó." });
    const nuevos = (vista.nuevos as string[]).join("\n");
    expect(nuevos).toContain("papeleo");
    expect(nuevos).not.toContain("caja");
  });
});
