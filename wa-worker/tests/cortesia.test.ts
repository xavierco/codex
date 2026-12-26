import { describe, expect, it } from "vitest";
import { handleInbound } from "../src/inbound.js";
import { greeting, renderMessage, type ReminderKind } from "../src/messages.js";
import { isCourtesy } from "../src/parser.js";
import { FakeStore } from "./fakes.js";

const KINDS: ReminderKind[] = ["r24", "r2", "cancel", "ack_confirm", "ack_cancel", "ask_cancel", "ack_thanks"];
const at = (utc: string) => new Date(`2026-03-10T${utc}:00Z`); // Caracas = UTC-4

describe("plantillas", () => {
  it.each([["09:00", "Buenos días"], ["15:59", "Buenos días"], ["16:00", "Buenas tardes"], ["22:59", "Buenas tardes"], ["23:00", "Buenas noches"], ["08:59", "Buenas noches"]])(
    "saludo a las %s UTC: %s", (utc, hello) => expect(greeting(at(utc))).toBe(hello));

  it.each(KINDS)("%s: sin doble punto, sin tuteo y con despedida del consultorio", (kind) => {
    const text = renderMessage(kind, { name: "Cristian", clinic: "Consultorio de Prueba", startsAt: at("15:30"), now: at("14:00") });
    expect(text).not.toMatch(/[ap]\.\s?m\.\*?\./);
    expect(text).not.toMatch(/(^|\s)(tu|te|respondes|escríbenos|deseas)(\s|[.,:?]|$)/i);
    expect(text).toContain("*Consultorio de Prueba*");
    expect(text).not.toContain("Saludos cordiales");
  });

  it("la cortesía desea según la hora", () => {
    const v = { name: "Cristian", clinic: "C", startsAt: at("15:00") };
    expect(renderMessage("ack_thanks", { ...v, now: at("14:00") })).toContain("un excelente día");
    expect(renderMessage("ack_thanks", { ...v, now: at("18:00") })).toContain("una excelente tarde");
    expect(renderMessage("ack_thanks", { ...v, now: at("23:30") })).toContain("una excelente noche");
  });
});

describe("parser de cortesía", () => {
  it.each(["gracias", "Muchas gracias!", "mucha gracias", "MIL GRACIAS 🙏", "se lo agradezco", "muy amable", "excelente, gracias", "perfecto gracias",
    "ok gracias", "Bendiciones", "Feliz día", "feliz tarde", "feliz noche", "que tenga buen día", "igualmente", "amén", "gracias doctora, feliz tarde"])(
    "cortesía: %s", (t) => expect(isCourtesy(t)).toBe(true));
  it.each(["si", "no", "1", "2", "3", "CANCELAR", "BAJA", "ok", "buenos días", "no gracias", "si gracias", "gracias ❌", "¿gracias?",
    "gracias pero me duele la muela desde anoche", "Muchas gracias, ¿a qué hora es la cita?"])("no es cortesía: %s", (t) => expect(isCourtesy(t)).toBe(false));
});

describe("anti-bucle", () => {
  it("la primera vez responde; la segunda calla y no abre revisión", async () => {
    const store = new FakeStore();
    store.said.push({ clinic_id: "A", phone: "584141234567", kind: "ack_confirm" });
    const say = (id: string, text: string) => handleInbound(store, "A", { id, phone: "584141234567", text });
    expect(await say("1", "Muchas gracias")).toMatchObject({ intent: "courtesy" });
    expect(await say("2", "igualmente")).toMatchObject({ intent: "courtesy" });
    expect(store.said.filter((s) => s.kind === "ack_thanks")).toHaveLength(1);
    expect(store.inbound.size).toBe(0); // nada pasa por la vía de revisión
  });
});
