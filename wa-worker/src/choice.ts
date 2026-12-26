// Qué contesta el paciente ante una oferta de horarios (0 % IA): número, «mantener» o una fecha. Ante la duda, null.
import { addDays, dayKey, weekday } from "./availability.js";

export type Choice = { type: "option"; n: number } | { type: "keep" } | { type: "date"; date: string };

const clean = (raw: string) => String(raw ?? "")
  .normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[\u20e3\ufe0f]/g, "")
  .replace(/[^a-z0-9/\-\s]/g, " ").replace(/\s+/g, " ").trim();

const TAIL = /( (por favor|porfa|porfavor|gracias|doctor|doctora))+$/;
const OPTION = /^(?:(?:si|ok|listo|perfecto) )?(?:(?:la |el )?(?:opcion|numero|nro) (?:numero )?|la )?([0-9])$/;
const KEEP = /^(?:(?:no )?(?:gracias )?)?(?:(?:mejor )?(?:mantener|mantengo|mantengan|mantenga)(?:la| la| mi)?(?: cita)?(?: actual| igual)?|(?:mejor )?(?:dejar|dejo|dejen|deje)(?:la|lo)?(?: la cita| mi cita)? (?:igual|asi|como esta)|dejela igual|dejelo asi|la dejo igual|no cambiar(?:la)?(?: (?:la |mi )?cita)?|no la cambie|no quiero cambiar(?:la)?(?: (?:la |mi )?cita)?)$/;

const WEEKDAYS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const FILLERS = new Set(("el la para pa este proximo siguiente dia mejor puede ser podria seria quisiera quiero deseo prefiero me gustaria " +
  "tienen tendran tiene hay habra algo horario horarios hora disponibilidad disponible cupo espacio que viene gracias doctor doctora dr dra " +
  "hola buenas buenos buen tardes dias noches si ok entonces reprogramar reprogramo reagendar cambiar cita mi fecha otro otra a").split(" "));

const valid = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
/** La próxima vez (desde hoy) que caiga ese día y mes; con año explícito, solo si no pasó. */
function dayMonth(today: string, d: number, m: number, year?: number): string | null {
  if (year !== undefined) { const day = valid(year < 100 ? 2000 + year : year, m, d); return day && day >= today ? day : null; }
  const y = Number(today.slice(0, 4));
  const day = valid(y, m, d);
  return day && day >= today ? day : valid(y + 1, m, d);
}
function findFrom(today: string, start: number, match: (day: string) => boolean): string | null {
  for (let i = start; i < 100; i++) if (match(addDays(today, i))) return addDays(today, i);
  return null;
}

type Rule = [RegExp, (m: RegExpMatchArray, today: string) => string | null];
const RULES: Rule[] = [
  [/\bpasado manana\b/, (_m, t) => addDays(t, 2)],
  [/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?(?![\d/-])/, (m, t) => dayMonth(t, +m[1], +m[2], m[3] ? +m[3] : undefined)],
  [new RegExp(`\\b(\\d{1,2}) de (${MONTHS.join("|")}|setiembre)(?: (?:de |del )?(\\d{4}))?\\b`), (m, t) =>
    dayMonth(t, +m[1], m[2] === "setiembre" ? 9 : MONTHS.indexOf(m[2]) + 1, m[3] ? +m[3] : undefined)],
  // «sábado» = el próximo, nunca hoy. «sábado 2» exige que coincidan día de la semana y número.
  [new RegExp(`\\b(${WEEKDAYS.join("|")})(?: (\\d{1,2}))?\\b`), (m, t) =>
    findFrom(t, 1, (d) => weekday(d) === WEEKDAYS.indexOf(m[1]) && (!m[2] || Number(d.slice(8)) === +m[2]))],
  [/\b(?:el dia|el|dia) (\d{1,2})\b/, (m, t) => findFrom(t, 0, (d) => Number(d.slice(8)) === +m[1])],
  // «en/por la mañana» habla del turno, no de un día.
  [/(?<!\bla )\bmanana\b/, (_m, t) => addDays(t, 1)],
  [/\bhoy\b/, (_m, t) => t],
];

export function parseDateRequest(text: string, now: Date): string | null {
  if (/[\u{1F44E}\u274C\u{1F6AB}\u2716]/u.test(text)) return null;
  const s = clean(text).replace(/\b(por favor|porfavor|porfa)\b/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, resolve] of RULES) {
    const m = s.match(re);
    if (!m) continue;
    // Todo lo demás tiene que ser relleno: un «no», otra fecha o una frase aparte lo vuelven ambiguo.
    const rest = s.replace(m[0], " ").split(" ").filter(Boolean);
    return rest.every((w) => FILLERS.has(w)) ? resolve(m, dayKey(now)) : null;
  }
  return null;
}

/** Fase 4: la fecha dentro de una frase que ya se sabe que pide cita («necesito una cita para hoy»). */
export function findDate(text: string, now: Date): string | null {
  const s = clean(text).replace(/\b(?:buen|buenos) dias?\b/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, resolve] of RULES) {
    const m = s.match(re);
    if (m) return resolve(m, dayKey(now));
  }
  return null;
}

export function parseChoice(text: string, now: Date): Choice | null {
  const s = clean(text).replace(TAIL, "");
  const option = OPTION.exec(s);
  if (option) return option[1] === "0" ? { type: "keep" } : { type: "option", n: Number(option[1]) };
  if (KEEP.test(s)) return { type: "keep" };
  const date = parseDateRequest(text, now);
  return date ? { type: "date", date } : null;
}

/** «No quiero reprogramar» no es pedir horarios. */
export const refusesReschedule = (text: string) => /\bno (?:(?:quiero|deseo|puedo|voy a) )?(?:la |lo )?(?:reprogram|reagend|cambi|pospon|posterg)/.test(clean(text));
