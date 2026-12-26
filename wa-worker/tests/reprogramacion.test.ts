import { describe, expect, it } from "vitest";
import { type Agenda, dayKey, daySlots, instant, isFree, proposeSlots, weekday } from "../src/availability.js";
import { parseChoice, parseDateRequest, refusesReschedule } from "../src/choice.js";
import { renderMessage } from "../src/messages.js";

/** Sábado 26/12/2026, 10:00 en Caracas. */
const NOW = new Date("2026-12-26T14:00:00Z");
const agenda = (o: Partial<Agenda> = {}): Agenda => ({ hours: null, busy: [], minutes: 30, now: NOW, currentStart: new Date(instant("2026-12-28", "08:00")), ...o });
const local = (iso: string) => `${dayKey(Date.parse(iso))} ${new Date(Date.parse(iso) - 4 * 3_600_000).toISOString().slice(11, 16)}`;

describe("fechas en español", () => {
  it.each([
    ["sábado", "2027-01-02"], ["el sabado", "2027-01-02"], ["Jueves", "2026-12-31"], ["el jueves por favor", "2026-12-31"],
    ["mañana", "2026-12-27"], ["pasado mañana", "2026-12-28"], ["30/12", "2026-12-30"], ["30-12", "2026-12-30"], ["5/1", "2027-01-05"],
    ["15 de enero", "2027-01-15"], ["el 5", "2027-01-05"], ["el día 28", "2026-12-28"], ["¿tienen el lunes?", "2026-12-28"],
    ["quiero cambiar la cita para el martes", "2026-12-29"],
  ])("%s → %s", (text, day) => expect(parseDateRequest(text, NOW)).toBe(day));
  it.each(["el sábado no puedo", "en la mañana", "por la mañana", "lunes o martes", "31/02", "5", "si", "el jueves en la tarde", "mañana tengo dolor", "sábado ❌"])(
    "%s es ambiguo", (text) => expect(parseDateRequest(text, NOW)).toBeNull());

  it.each([["1", 1], ["4️⃣", 4], ["opción 2", 2], ["la 3", 3], ["la opcion 1 por favor", 1]])("opción %s", (t, n) =>
    expect(parseChoice(t, NOW)).toEqual({ type: "option", n }));
  it.each(["0", "mantener", "dejar igual", "no cambiar", "mejor mantener mi cita", "dejarla como está, gracias"])("mantiene: %s", (t) =>
    expect(parseChoice(t, NOW)).toEqual({ type: "keep" }));
  it("«el 3» es una fecha, no una opción", () => expect(parseChoice("el 3", NOW)).toEqual({ type: "date", date: "2027-01-03" }));
  it("negarse no es pedir horarios", () => {
    expect(refusesReschedule("no quiero reprogramar")).toBe(true);
    expect(refusesReschedule("no puedo, quiero reprogramar")).toBe(false);
  });
});

describe("disponibilidad", () => {
  it("sin horario configurado (como el panel): L–V 8–12 y 1–5; sábado, domingo y feriados cerrados", () => {
    const monday = daySlots("2027-01-04", agenda());
    expect(monday).toHaveLength(16);
    expect(monday[8]).toBe(instant("2027-01-04", "13:00"));
    for (const closed of ["2027-01-02", "2026-12-27", "2026-12-31", "2027-01-01"]) expect(daySlots(closed, agenda())).toEqual([]);
  });
  it.each([["18:00", "19:00", "16:30"], ["06:00", "07:00", "16:30"], ["16:00", "19:00", "15:30"]])(
    "un descanso %s–%s fuera de la jornada no ofrece horas antes de abrir ni después de cerrar", (breakFrom, breakTo, last) => {
      const hours = { days: [1], from: "08:00", to: "17:00", breakFrom, breakTo };
      const times = daySlots("2027-01-04", agenda({ hours })).map((t) => local(new Date(t).toISOString()).slice(11));
      expect([times[0], times.at(-1)]).toEqual(["08:00", last]);
    });
  it("respeta el horario configurado", () => {
    const hours = { days: [0], from: "09:00", to: "11:00", breakFrom: "", breakTo: "" };
    expect(daySlots("2026-12-27", agenda({ hours }))).toHaveLength(4);
    expect(daySlots("2026-12-28", agenda({ hours }))).toEqual([]);
  });
  it("sin solapamientos, con la duración real, sin la hora actual ni antes de una hora", () => {
    const busy = [{ start: instant("2026-12-28", "09:00"), end: instant("2026-12-28", "10:00") }];
    const a = agenda({ busy, minutes: 60 });
    const times = daySlots("2026-12-28", a).map((t) => local(new Date(t).toISOString()).slice(11));
    expect(times.slice(0, 2)).toEqual(["10:00", "10:30"]); // 08:00 es la actual y 08:30 chocaría
    const today = agenda({ now: new Date(instant("2026-12-28", "10:00")), currentStart: new Date(0) });
    expect(daySlots("2026-12-28", today)[0]).toBe(instant("2026-12-28", "11:00"));
    expect(isFree(instant("2026-12-28", "09:30"), a)).toBe(false);
    expect(isFree(instant("2026-12-28", "10:00"), a)).toBe(true);
  });
  it("los más cercanos: 4, máximo 2 por día", () => {
    const { slots } = proposeSlots(agenda());
    expect(slots.map((s) => local(s.starts_at))).toEqual(["2026-12-28 08:30", "2026-12-28 13:00", "2026-12-29 08:00", "2026-12-29 13:00"]);
    expect(slots.map((s) => s.idx)).toEqual([1, 2, 3, 4]);
  });
  it("día pedido; si no hay, desde el siguiente", () => {
    const day = proposeSlots(agenda(), "2027-01-04");
    expect(day.context).toBe("date");
    expect(day.slots.map((s) => local(s.starts_at).slice(11))).toEqual(["08:00", "08:30", "13:00", "13:30"]);
    const sunday = proposeSlots(agenda(), "2026-12-27");
    expect(sunday.context).toBe("date_full");
    expect(sunday.slots.every((s) => dayKey(Date.parse(s.starts_at)) > "2026-12-27" && weekday(dayKey(Date.parse(s.starts_at))) !== 0)).toBe(true);
  });
});

describe("mensajes", () => {
  const v = { name: "Ana Prueba", doc: "V-****5678", clinic: "Consultorio de Prueba", startsAt: new Date(instant("2026-12-28", "14:00")), now: NOW };
  it.each(["initial", "date", "date_full", "taken"] as const)("oferta %s: lista numerada, sin doble punto", (context) => {
    const text = renderMessage("ack_reschedule_offer", { ...v, offer: { context, requestedDate: "2027-01-02", slots: proposeSlots(agenda()).slots } });
    expect(text).toContain("*Ana Prueba*");
    expect(text).not.toContain("Doc.");
    expect(text).toContain("*4* Martes, 29/12 · 1:00 p. m.\n");
    expect(text).toContain("(*1*–*4*)");
    expect(text).not.toMatch(/[ap]\.\s?m\.\*?\./);
    expect(text).toContain("*Consultorio de Prueba*");
    expect(text).not.toContain("Saludos cordiales");
  });
  it.each(["ack_reschedule_done", "ack_reschedule_keep"] as const)("%s", (kind) => {
    const text = renderMessage(kind, v);
    expect(text).toContain("🗓️ *Lunes, 28/12*\n🕐 *2:00 p. m.*");
    expect(text).not.toMatch(/[ap]\.\s?m\.\*?\./);
  });
});
