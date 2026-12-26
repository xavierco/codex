import { describe, expect, it } from "vitest";
import { handleInbound } from "../src/inbound.js";
import { renderMessage } from "../src/messages.js";
import { classifyReply, replyDetail } from "../src/parser.js";
import { FakeStore } from "./fakes.js";

describe("clasificador de respuestas (Fase 2, 0 % IA)", () => {
  it.each([
    "SI", "Sí", "sí.", "  SÍ!!  ", "siii", "Confirmo", "sí confirmo", "Si, confirmo. Gracias", "voy", "Sí voy a ir", "asisto", "Claro", "claro que sí",
    "Perfecto 👍", "listo", "ok", "OK gracias", "1", "1️⃣", "Buenos días doctora, sí asistiré", "allá estaré", "de una", "Sí, por supuesto ✅",
  ])("confirma: %j", (t) => expect(classifyReply(t)).toBe("confirm"));

  it.each([
    "NO", "no.", "Nooo", "no puedo", "No puedo ir", "no voy", "No podré asistir", "no puedo asistir a la cita", "cancelar", "Cancelo",
    "cancelar la cita", "3", "3️⃣", "no, gracias", "Hola, no voy a poder ir, lo siento", "claro que no", "no asistiré 😔",
  ])("cancela: %j", (t) => expect(classifyReply(t)).toBe("cancel"));

  it.each([
    "no confirmo", "si no puedo te aviso", "sí, pero llego tarde", "no, sí voy", "si 3", "ok no", "no claro", "no hay problema", "no sé", "todavía no sé si voy",
    "¿sí?", "puedo cancelar con tarjeta?", "voy a cancelar en efectivo", "voy tarde", "cuánto cuesta", "me duele mucho", "gracias", "hola", "👍", "👎", "ok 👎",
    "", "4", "0", "a la cita", "sí a la cita", "claro que no voy", "no voy a confirmar", "no me confirmes todavía",
  ])("ambiguo, no decide: %j", (t) => expect(classifyReply(t)).toBe("unknown"));

  it.each(["reprogramar", "Quiero reagendar", "cambiar cita", "¿podemos cambiar la hora?", "no puedo, mejor otro día", "no voy, quiero reprogramar", "2", "posponer"])(
    "reprogramar: %j", (t) => expect(classifyReply(t)).toBe("reschedule"));

  it.each(["BAJA", "baja por favor", "STOP", "no me escriban más", "no, baja"])("BAJA manda: %j", (t) => expect(classifyReply(t)).toBe("optout"));

  it("lo que no es claro no se anota como sí ni como no", async () => {
    const store = new FakeStore();
    for (const [i, text] of ["¿ok?", "vale?", "no?"].entries()) expect((await handleInbound(store, "A", { id: `m${i}`, phone: "584141234567", text })).intent).toBe("unknown");
  });
});

describe("fuerza de la respuesta (cancelación en dos pasos)", () => {
  it.each(["CANCELAR", "cancelar cita", "Cancelar la cita, por favor", "sí, cancelar", "si cancelar"])("cancelación explícita: %j", (t) => {
    expect([classifyReply(t), replyDetail(t)]).toEqual(["cancel", "explicit"]);
  });
  it.each(["no", "Nooo", "nop", "no, gracias"])("«no» suelto: %j", (t) => expect([classifyReply(t), replyDetail(t)]).toEqual(["cancel", "keep"]));
  it.each(["no cancelar", "No, no cancelen la cita", "no quiero cancelar", "no la cancelen"])("nunca cancela: %j", (t) => {
    expect([classifyReply(t), replyDetail(t)]).toEqual(["unknown", "keep"]);
  });
  it.each(["no puedo ir", "3", "cancelo", "claro que no", "no puedo ir, cancelar", "si", "ok", "listo", "¿cancelar?", "si cancelo en efectivo"])("no es explícito: %j", (t) => {
    expect(replyDetail(t)).toBe("plain");
  });
  it.each(["confirmo", "sí voy a ir", "1", "ahí estaré"])("confirmación inequívoca: %j", (t) => expect(replyDetail(t)).toBe("explicit"));
});

describe("acuses", () => {
  const vars = { name: "Ana", clinic: "Clínica Sonrisa", startsAt: new Date("2031-03-10T15:00:00Z") };
  const at = { ...vars, now: new Date("2031-03-09T14:00:00Z") };
  it("confirmación, sin datos clínicos", () => {
    expect(renderMessage("ack_confirm", at)).toContain("ha quedado *confirmada*");
  });
  it("cancelación hecha: confirma y se despide, sin ofrecer agendar ni reprogramar", () => {
    const text = renderMessage("ack_cancel", at);
    expect(text).toMatch(/^Entendido, \*Ana\*\. Su cita del .+ quedó \*cancelada\*, según su solicitud\.\n\nQue tenga un excelente día\.\n\*Clínica Sonrisa\*$/);
    expect(text).not.toMatch(/agendar|reprogramar|nueva fecha|escríbanos|Saludos cordiales/i);
  });
  it("pregunta de cancelación: formato exacto, sin documento", () => {
    const text = renderMessage("ask_cancel", { ...at, name: "Ana Prueba", doc: "V-****0111" });
    expect(text.replace(/🗓️ \*[^*]+\*\n🕐 \*[^*]+\*/, "🗓️ *D*\n🕐 *H*")).toBe(
      "Para evitar errores, *Ana Prueba*, ¿nos confirma que desea *cancelar* su cita?\n\n🗓️ *D*\n🕐 *H*\n\n*1* Cancelar\n*2* Mantener mi cita\n*3* Reprogramar\n\n*Clínica Sonrisa*");
  });
});
