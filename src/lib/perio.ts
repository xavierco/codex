// Periodontograma: datos, validación y cálculos. Sin dependencias de servidor: también lo usa el navegador.
//
// Una revisión es un mapa plano «clave → valor» con SOLO lo anotado:
//   "16.v.2.pd" profundidad de sondaje, mm (0 a 19)
//   "16.v.2.gm" margen gingival, mm (−19 a 19). SENTIDO INTERNO ÚNICO: + es recesión (margen hacia la raíz de la línea
//               amelocementaria) y − es margen coronal. El signo que se VE es una preferencia del consultorio.
//   "16.v.2.b" sangrado · ".su" supuración · ".p" placa (true)
//   "16.missing" · "16.implant" (true) · "16.mob" movilidad 1 a 3 · "16.furc.v" grado de furca 1 a 3
// Cara: v vestibular, l palatino o lingual. Sitio: 0 mesial, 1 central, 2 distal.
// Lo que no está en el mapa NO se anotó: un margen sin clave no es un 0.

export type Valor = number | boolean | null;
export type Datos = Record<string, number | boolean>;
export type Cambio = [string, Valor];
export type Cara = "v" | "l";
export type Sitio = { t: number; f: Cara; i: number };
export type Prefs = { signo: "positivo" | "negativo"; orden: "arcada" | "diente"; sangrado: "antes" | "despues" };
export const PREFS: Prefs = { signo: "positivo", orden: "arcada", sangrado: "antes" };

export const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
export const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
export const ALL = [...UPPER, ...LOWER];
export const isUpper = (t: number) => t < 30;
/** Lado derecho del paciente: a la izquierda en pantalla. */
export const isRight = (t: number) => [1, 4].includes(Math.floor(t / 10));
export const SITE = ["mesial", "central", "distal"];
export const screenSites = (t: number) => (isRight(t) ? [2, 1, 0] : [0, 1, 2]);
export const faceName = (t: number, f: Cara) => (f === "v" ? "vestibular" : isUpper(t) ? "palatino" : "lingual");
/** Furca: molares superiores V, M, D; molares inferiores V, L; primeros premolares superiores M, D. */
export const furcations = (t: number): string[] => (t % 10 >= 6 ? (isUpper(t) ? ["v", "m", "d"] : ["v", "l"]) : t === 14 || t === 24 ? ["m", "d"] : []);
export const ROMAN = ["–", "I", "II", "III"];
export const FLAGS = { b: "sangrado", su: "supuración", p: "placa" } as const;
export type Flag = keyof typeof FLAGS;

const entero = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** null borra la clave. Devuelve el motivo si el cambio no es válido. */
export function cambioMalo(cambio: unknown): string | null {
  if (!Array.isArray(cambio) || cambio.length !== 2 || typeof cambio[0] !== "string") return "Cambio con forma no válida.";
  const [clave, v] = cambio as [string, unknown];
  const [diente, ...resto] = clave.split(".");
  const t = Number(diente);
  if (!ALL.includes(t) || diente !== String(t)) return `Diente no válido: ${clave.slice(0, 20)}`;
  const campo = resto.join(".");
  const sitio = /^[vl]\.[012]\.(pd|gm|b|su|p)$/.exec(campo);
  let ok = false;
  if (sitio) ok = v === null || (sitio[1] === "pd" ? entero(v, 0, 19) : sitio[1] === "gm" ? entero(v, -19, 19) : typeof v === "boolean");
  else if (campo === "missing" || campo === "implant") ok = v === null || typeof v === "boolean";
  else if (campo === "mob") ok = v === null || entero(v, 0, 3);
  else if (/^furc\.[vmdl]$/.test(campo)) ok = furcations(t).includes(campo.slice(5)) && (v === null || entero(v, 0, 3));
  return ok ? null : `Valor o campo no válido: ${clave.slice(0, 20)}`;
}

/** Aplica cambios ya validados. Un false, o un 0 en movilidad y furca, es lo mismo que no anotarlo. */
export function aplicar(datos: Datos, cambios: Cambio[]): Datos {
  const salida = { ...datos };
  for (const [clave, v] of cambios) {
    if (v === null || v === false || (v === 0 && /\.(mob|furc\.[vmdl])$/.test(clave))) delete salida[clave];
    else salida[clave] = v;
  }
  return salida;
}

export type Punto = { pd: number | null; gm: number | null; b: boolean; su: boolean; p: boolean };
export type Diente = { missing: boolean; implant: boolean; mob: number; furc: Record<string, number>; v: Punto[]; l: Punto[] };
export type Examen = Record<number, Diente>;

export function examen(datos: Datos): Examen {
  const punto = (k: string): Punto => ({
    pd: (datos[`${k}.pd`] as number) ?? null, gm: (datos[`${k}.gm`] as number) ?? null,
    b: !!datos[`${k}.b`], su: !!datos[`${k}.su`], p: !!datos[`${k}.p`],
  });
  return Object.fromEntries(ALL.map((t) => [t, {
    missing: !!datos[`${t}.missing`], implant: !!datos[`${t}.implant`], mob: (datos[`${t}.mob`] as number) ?? 0,
    furc: Object.fromEntries(furcations(t).map((w) => [w, (datos[`${t}.furc.${w}`] as number) ?? 0])),
    v: [0, 1, 2].map((i) => punto(`${t}.v.${i}`)), l: [0, 1, 2].map((i) => punto(`${t}.l.${i}`)),
  }]));
}

export const probed = (s: Punto) => s.pd !== null;
/** Nivel de inserción = sondaje + margen. Sin margen anotado es una ESTIMACIÓN y se muestra como tal. */
export function cal(diente: Diente, s: Punto): { v: number; estimado: boolean } | null {
  return !diente.implant && s.pd !== null ? { v: s.pd + (s.gm ?? 0), estimado: s.gm === null } : null;
}
export const sev = (pd: number) => (pd >= 6 ? 2 : pd >= 4 ? 1 : 0);
export const fmt = (n: number) => (n < 0 ? "−" + -n : String(n));
/** El margen como se muestra: el signo es preferencia; el dato guardado no cambia. */
export const margenVisto = (gm: number, prefs: Prefs) => (gm === 0 ? "0" : (prefs.signo === "positivo" ? gm : -gm) > 0 ? `+${Math.abs(gm)}` : `−${Math.abs(gm)}`);
export const nombreSitio = (c: Sitio) => `${c.t} ${faceName(c.t, c.f)} ${SITE[c.i]}`;

/** Recorrido de la sonda por todos los sitios. */
export function recorrido(orden: Prefs["orden"]): Sitio[] {
  const out: Sitio[] = [];
  // dir 1: la sonda avanza hacia la derecha de la pantalla; -1 hacia la izquierda.
  const add = (t: number, f: Cara, dir: number) => (dir > 0 ? screenSites(t) : screenSites(t).reverse()).forEach((i) => out.push({ t, f, i }));
  const rev = (a: number[]) => [...a].reverse();
  if (orden === "arcada") {
    UPPER.forEach((t) => add(t, "v", 1)); rev(UPPER).forEach((t) => add(t, "l", -1));
    rev(LOWER).forEach((t) => add(t, "l", -1)); LOWER.forEach((t) => add(t, "v", 1));
  } else {
    UPPER.forEach((t) => { add(t, "v", 1); add(t, "l", 1); });
    rev(LOWER).forEach((t) => { add(t, "v", -1); add(t, "l", -1); });
  }
  return out;
}

/** Siguiente sitio en la dirección d, saltando ausentes; null si no hay más. */
export function paso(camino: Sitio[], x: Examen, desde: Sitio, d: 1 | -1): Sitio | null {
  let k = camino.findIndex((c) => c.t === desde.t && c.f === desde.f && c.i === desde.i) + d;
  while (camino[k] && x[camino[k].t].missing) k += d;
  return camino[k] ?? null;
}

/** Resumen: solo dientes naturales presentes; los implantes van aparte. */
export function resumen(x: Examen) {
  const r = { sites: 0, b: 0, p: 0, mid: 0, deep: 0, calSum: 0, calN: 0, estimados: 0, missing: 0, implants: 0, implantB: 0, total: 0 };
  for (const t of ALL) {
    const d = x[t];
    if (d.missing) { r.missing++; continue; }
    const todos = [...d.v, ...d.l];
    if (d.implant) { r.implants++; r.implantB += todos.filter((s) => s.b).length; continue; }
    for (const s of todos) {
      r.total++;
      if (!probed(s) && !s.b && !s.p && !s.su) continue;
      r.sites++; if (s.b) r.b++; if (s.p) r.p++;
      const n = cal(d, s);
      if (!n) continue;
      if (sev(s.pd!) === 1) r.mid++; if (sev(s.pd!) === 2) r.deep++;
      r.calSum += n.v; r.calN++; if (n.estimado) r.estimados++;
    }
  }
  return {
    ...r,
    bop: r.sites ? Math.round((100 * r.b) / r.sites) : null,
    plaque: r.sites ? Math.round((100 * r.p) / r.sites) : null,
    cal: r.calN ? r.calSum / r.calN : null,
  };
}

export const METRICAS = [
  ["Sangrado", "bop", "%"], ["Placa", "plaque", "%"], ["Sitios 4–5 mm", "mid", ""],
  ["Sitios ≥6 mm", "deep", ""], ["NI medio", "cal", " mm"], ["Dientes ausentes", "missing", ""],
] as const;
export const mostrar = (v: number | null, unidad: string) => (v === null ? "–" : (unidad === " mm" ? v.toFixed(1).replace(".", ",") : String(v)) + unidad);

/**
 * ¿El sitio empeoró (1), mejoró (-1) o sigue igual (0)? 2 mm o más en sondaje o en inserción. La inserción solo se
 * compara si el margen se anotó en las dos: una estimada no puede fabricar un cambio.
 */
export function tendencia(antes: Diente, a: Punto, ahora: Diente, b: Punto): 1 | -1 | 0 {
  const dp = b.pd! - a.pd!;
  const na = cal(antes, a), nb = cal(ahora, b);
  const dc = na && nb && !na.estimado && !nb.estimado ? nb.v - na.v : 0;
  return dp >= 2 || dc >= 2 ? 1 : dp <= -2 || dc <= -2 ? -1 : 0;
}

/** Para decir en palabras un cambio que no llegó a guardarse. */
export function describir([clave, v]: Cambio): string {
  const [t, f, i, campo] = clave.split(".");
  if (i === undefined || f === "furc") {
    const nombre = f === "missing" ? "ausente" : f === "implant" ? "implante" : f === "mob" ? "movilidad" : `furca ${i}`;
    return `${t} ${nombre}: ${v === true ? "sí" : v === false || v === null ? "no" : v}`;
  }
  const que = campo === "pd" ? "sondaje" : campo === "gm" ? "margen (+ recesión)" : FLAGS[campo as Flag];
  return `${nombreSitio({ t: Number(t), f: f as Cara, i: Number(i) })}, ${que}: ${v === null ? "borrado" : v === true ? "sí" : v === false ? "no" : v}`;
}
