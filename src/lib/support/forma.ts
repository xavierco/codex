// Cómo se ve y se saluda en el chat. Sin dependencias de servidor: lo usan la pantalla y el servidor.
import { TZ } from "@/lib/time";

/** Prefijo de lo que el chat con sesión guarda en la pestaña; se borra al cerrar sesión. */
export const CLAVE_AYUDA = "citadent-ayuda";

/**
 * Los pasos numerados, uno por línea. Solo corta si hay una lista de verdad (1., 2., …): «10.30», «USD 1.» o un número
 * suelto al final de una frase quedan como están.
 */
export function enLineas(texto: string): string {
  const cortes: number[] = [];
  for (const m of texto.matchAll(/(?<!(?:USD|Bs\.?|\$)\s*)(?<=^|\s)(\d{1,2})[.)][ \t]+(?=[\p{Lu}¿¡«])/gu)) {
    if (Number(m[1]) === cortes.length + 1) cortes.push(m.index);
  }
  if (cortes.length < 2) return texto;
  const lineas = cortes.reduceRight((t, i) => (i ? `${t.slice(0, i).trimEnd()}\n${t.slice(i)}` : t), texto).split("\n");
  // Cada paso es una frase: lo que siga al último (la pregunta, una nota) va aparte.
  const u = lineas.findLastIndex((l) => /^\d{1,2}[.)]\s/.test(l));
  lineas[u] = lineas[u].replace(/^(\d{1,2}[.)]\s+.*?[.!?…]["»)]?(?<!\b(?:Dr|Dra|Sr|Sra|Lic|Ing|Od|Bs)\.))[ \t]+(?=[\p{Lu}¿¡«])/u, "$1\n");
  return lineas.join("\n");
}

export type Bloque = { texto: string } | { pasos: string[]; desde: number };

/** Lo que se pinta: párrafos y listas numeradas. Una pregunta nunca es un paso y la última va aparte. */
export function bloques(texto: string): Bloque[] {
  const salida: Bloque[] = [];
  const conPregunta = /^(.*[.!])\s+(¿[^¿]*\?)$/;
  for (const linea of enLineas(texto).split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [, numero, paso] = linea.match(/^(\d{1,2})[.)]\s+(.*)$/) ?? [];
    const esPaso = paso !== undefined && !paso.startsWith("¿");
    const [, cuerpo, pregunta] = (paso ?? linea).match(conPregunta) ?? [undefined, paso ?? linea, undefined];
    if (esPaso) {
      const ultimo = salida.at(-1);
      if (ultimo && "pasos" in ultimo) ultimo.pasos.push(cuerpo!);
      else salida.push({ pasos: [cuerpo!], desde: Number(numero) });
    } else salida.push({ texto: cuerpo! });
    if (pregunta) salida.push({ texto: pregunta });
  }
  return salida;
}

/** Las partes que devuelve la IA, en líneas; si llegan pegadas en una, se separan. */
export function unirPartes(v: { entrada?: unknown; pasos?: unknown; pregunta?: unknown }): string {
  const texto = (x: unknown) => (typeof x === "string" ? x.trim() : "");
  const pasos = (Array.isArray(v.pasos) ? v.pasos : []).map((p) => texto(p).replace(/\s*\n\s*/g, " ").replace(/^\d{1,2}[.)]\s*/, "")).filter(Boolean).slice(0, 3);
  return enLineas([texto(v.entrada), ...pasos.map((p, i) => `${i + 1}. ${p}`), texto(v.pregunta)].filter(Boolean).join("\n"));
}

/** La app ya saluda: se quita el saludo con el que empiece la IA para que no salga doble. */
export function sinSaludo(texto: string): string {
  const resto = texto.replace(
    /^\s*¡?(?:[Hh]ola|[Bb]uen(?:os d[ií]as|as tardes|as noches| d[ií]a)|[Bb]uenas(?=\s*[!,.])|[Ss]aludos)(?:,\s*(?:(?:Dr|Dra|Sr|Sra|Lic|Ing|Od)\.\s*)?\p{Lu}\p{Ll}+)?\s*(?:[!.,:;]\s*)?(?:👋\s*)?/u,
    "",
  );
  return resto === texto ? texto : resto.charAt(0).toUpperCase() + resto.slice(1);
}

export const esSaludo = (texto: string) => /^\W*(hola+|buen[oa]s? (d[ií]as?|tardes|noches)|buen d[ií]a|buenas|saludos)(?![\p{L}])/iu.test(texto);
const RELLENO = /(?<!\p{L})(hola+|holis|buen[oa]?s?|d[ií]as?|tardes|noches|saludos|qu[eé] tal|c[oó]mo (est[aá]s?|est[aá]n|te va)|citadent|doctora?|dra?)(?!\p{L})/giu;
/** ¿Solo saluda, sin contar nada? */
export const soloSaluda = (texto: string) => esSaludo(texto) && !/[\p{L}\d]/u.test(texto.replace(RELLENO, ""));

export const SEGUIMOS = "¿Seguimos con eso o necesitas otra cosa?";
/** Lo que se pregunta tras saludar, con o sin solicitud sin cerrar. */
export const preguntaSaludo = (solicitud?: string | null) => (solicitud ? `Tu solicitud n.º ${solicitud} sigue abierta. ${SEGUIMOS}` : "¿En qué te ayudo hoy?");
/** El saludo al volver tras una pausa y al contestar un «hola». */
export function saludoCordial(nombre: string, cuando: Date, solicitud?: string | null): string {
  return `${saludoHora(cuando)}${nombre ? `, ${nombre}` : ""} 👋 Qué gusto verte de nuevo. ${preguntaSaludo(solicitud)}`;
}

const enCaracas = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-VE", { timeZone: TZ, hourCycle: "h23", ...o }).format(d);

/** «Buenas tardes, Ana. Con gusto te ayudo.», con la hora del consultorio. El nombre solo se pone aquí. */
export function saludoConsulta(nombre: string, cuando: Date): string {
  return `${saludoHora(cuando)}${nombre ? `, ${nombre}` : ""}. Con gusto te ayudo.`;
}

export function saludoHora(cuando: Date): string {
  const h = Number(enCaracas(cuando, { hour: "2-digit" }));
  return h >= 5 && h < 12 ? "Buenos días" : h >= 12 && h < 19 ? "Buenas tardes" : "Buenas noches";
}

export function separadorConsulta(cuando: Date, ahora: Date = new Date()): string {
  const dia = (d: Date) => enCaracas(d, { day: "2-digit", month: "2-digit" });
  return `Nueva consulta · ${dia(cuando) === dia(ahora) ? "hoy" : dia(cuando)} ${enCaracas(cuando, { hour: "2-digit", minute: "2-digit" })}`;
}

// Cierre por el cliente: preguntas fijas que se contestan con botones. El nombre va solo en lo que se muestra.
const PIDE_CIERRE = /^(¡Qué bueno que ya quedó(, [^!]+)?!|Para no equivocarme:) ¿Cierro tu solicitud n\.º [\w-]+\?$/;
const PIDE_MAS = /^(¡Qué bueno que ya quedó(, [^!]+)?!|¡Con gusto(, [^!]+)?!) ¿Te ayudo con algo más\?$/;
export const esPreguntaDeCierre = (texto: string) => PIDE_CIERRE.test(texto);
export const esPreguntaDeAlgoMas = (texto: string) => PIDE_MAS.test(texto);
export const opcionesDe = (texto: string): string[] =>
  esPreguntaDeCierre(texto) ? ["Sí, ciérrala", "No, sigue pendiente"] : esPreguntaDeAlgoMas(texto) ? ["No, eso es todo", "Sí, otra cosa"] : [];
