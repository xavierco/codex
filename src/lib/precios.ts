// Importar la lista de precios: lectura de cifras, columnas y vista previa. Sin servidor ni base de datos:
// la pantalla lo usa para mostrar y el servidor lo vuelve a correr antes de guardar.
import { parseCents } from "./money";

export const MAX_PRECIOS = 2000;
const MAX_CENTS = 1_000_000 * 100;

/** Una fila con datos del archivo, con su número de fila tal como se ve en la hoja. `formatos`: celdas en otra moneda. */
export type Renglon = { line: number; cells: string[]; formatos?: Record<string, string> };
export type Fila = { line: number; nombre: string; precio: string };
export type Columnas = { encabezado: number; nombre: number; precio: number };
export type Servicio = { id: string; name: string; price_usd_cents: number };
export type Precio = { cents: number } | { opciones: number[] } | { error: string };

/** Sin mayúsculas, acentos ni espacios repetidos. */
export const clave = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const OTRA_MONEDA = /(?<!\p{L})(bs\.?s?|bsf|bsd|ves|vef|bol[ií]vares|bol[ií]var|cop|pesos?)(?!\p{L})/iu;
/** Otros símbolos, y formatos de celda de Excel que no son dólares: «[$€-2]», o el «$» de un país con pesos. */
const OTRO_SIMBOLO = /[€£¥₡₲₱₩]|(?<!\p{L})(eur|euros?)(?!\p{L})|\[\$(?!(us\$|u\$s|usd|\$)?\s*[-\]])|\[\$\$-(80a|240a|2c0a|340a|380a|480a|es-(ar|cl|co|cu|do|mx|uy))\]/iu;
export const monedaAjena = (textos: string[]) =>
  textos.some((t) => {
    const s = t.replace(/[\\"]/g, ""); // los formatos escapan las letras: «\B\s»
    return OTRA_MONEDA.test(s) || OTRO_SIMBOLO.test(s);
  });
/** «Ref» (referencia) es como se escriben los dólares en Venezuela. */
const REF = /(?<!\p{L})ref(?!\p{L})[.:]*/giu;

/** Las celdas numéricas de Excel llegan con punto decimal: se dejan sin ambigüedad («1.125» no es mil ciento veinticinco). */
export function numeroCanonico(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? (Math.round(n * 100) / 100).toFixed(2) : n.toFixed(6);
}

export function leerPrecio(texto: string): Precio {
  const crudo = texto.trim();
  if (!crudo) return { error: "Sin precio." };
  if (OTRA_MONEDA.test(crudo)) return { error: "No está en dólares; la lista es en USD y no se convierte." };
  let t = crudo.replace(REF, " ").replace(/us\s*\$|u\$s|usd|d[oó]lares|\$/gi, " ").replace(/\s+/g, " ").trim();
  if (/\d\s*(-|–|—|\/|a|o|hasta)\s*\d/i.test(t)) return { error: `«${crudo}» es un rango; deje un solo precio.` };
  if (/^[-−–]\s*\d|^\(\s*[\d.,]+\s*\)$/.test(t)) return { error: "El precio es negativo." };
  if (/^\d{1,3}( \d{3})+([.,]\d{1,2})?$/.test(t)) t = t.replace(/ /g, "");

  let canonico: string;
  if (/^\d+([.,]\d{1,2})?$/.test(t)) canonico = t.replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t)) canonico = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(t)) canonico = t.replace(/,/g, "");
  else if (/^\d{1,3}([.,])\d{3}(\1\d{3})+$/.test(t)) canonico = t.replace(/[.,]/g, "");
  else if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(t)) {
    // «1.250»: mil doscientos cincuenta o uno con veinticinco. Lo decide la persona.
    const digitos = Number(t.replace(/[.,]/, ""));
    const opciones = [digitos * 100, ...(digitos % 10 === 0 ? [digitos / 10] : [])].filter((c) => c <= MAX_CENTS);
    return opciones.length ? { opciones } : { error: "El precio es demasiado grande." };
  } else if (/^\d+[.,]\d+$/.test(t)) return { error: `«${crudo}» tiene más de dos decimales.` };
  else return { error: `«${crudo}» no es un precio.` };

  const cents = parseCents(canonico);
  if (cents === null || cents > MAX_CENTS) return { error: "El precio es demasiado grande." };
  return cents ? { cents } : { error: "El precio es cero." };
}

/* ---------- Columnas ---------- */

const PALABRA_PRECIO = /(?<!\p{L})(precios?|valor|valores|costos?|tarifas?|usd|montos?)(?!\p{L})|\$/u;
/** En orden de preferencia cuando hay varias columnas que podrían ser el nombre. */
const PALABRAS_NOMBRE = [/tratamientos?/, /servicios?/, /procedimientos?/, /nombres?/, /descripcion/];
const esNombre = (t: string) => !/(?<!\p{L})(codigo|cod)(?!\p{L})/u.test(t) && PALABRAS_NOMBRE.some((r) => r.test(t));
/** Una columna «Ref» a secas puede ser dólares o el código del producto. */
export const esRef = (celda: string) => /^(en )?ref[.:]*$/.test(clave(celda));
/** Lo que solo tiene un precio: «$», «USD», «Ref» o céntimos (el «.00» de una celda numérica no cuenta). */
const MARCA_PRECIO = /\$|usd|(?<!\p{L})ref(?!\p{L})|,\d{1,2}$|\.(?!00$)\d{1,2}$/iu;
const tipoDeCabecera = (celda: string) => {
  const t = clave(celda);
  if (!t || t.length > 60) return "";
  return PALABRA_PRECIO.test(t) ? "precio" : esRef(t) ? "ref" : esNombre(t) ? "nombre" : "";
};
const esCifra = (celda: string) => !("error" in leerPrecio(celda));
/** 1, 2, 3…: la numeración de las filas no es un precio. */
const esNumeracion = (celdas: string[]) => {
  const llenas = celdas.map((c) => c.trim()).filter(Boolean);
  return llenas.length > 1 && llenas.every((c, i) => Number(c) === Number(llenas[0]) + i && Number.isInteger(Number(c)));
};
const mayor = (ancho: number, puntos: (columna: number) => number, excepto: number) => {
  let mejor = excepto === 0 ? 1 : 0;
  for (let c = 0; c < ancho; c++) if (c !== excepto && puntos(c) > puntos(mejor)) mejor = c;
  return mejor;
};

/** Fila de encabezados (aunque haya títulos encima; -1 si no hay) y las dos columnas propuestas. */
export function proponer(filas: Renglon[]): Columnas {
  // Con las dos palabras vale aunque un título de encima traiga una fecha o un año. Con una sola tiene que ser una
  // cabecera corta y estar antes del primer precio.
  const hayPrecio = filas.findIndex((f) => f.cells.some(esCifra));
  const primerPrecio = hayPrecio < 0 ? Infinity : hayPrecio;
  const candidatas = filas
    .slice(0, 30)
    .map((f, indice) => ({ indice, celdas: f.cells, tipos: f.cells.map(tipoDeCabecera) }))
    .filter((c) => c.celdas.filter((x) => x.trim()).length >= 2 && !c.celdas.some(esCifra));
  const cabecera =
    candidatas.find((c) => (c.indice < primerPrecio || c.indice < 8) && c.tipos.includes("nombre") && c.tipos.some((t) => t === "precio" || t === "ref")) ??
    candidatas.find((c) => c.indice < primerPrecio && c.tipos.some((tipo, i) => tipo && c.celdas[i].trim().split(/\s+/).length <= 2));
  const encabezado = cabecera?.indice ?? -1;
  const titulos = (cabecera ? filas[encabezado].cells : []).map(clave);
  const datos = filas.slice(encabezado + 1);
  const ancho = Math.max(2, ...filas.map((f) => f.cells.length));
  const cuenta = (vale: (celda: string) => boolean) => (c: number) => datos.filter((f) => vale(f.cells[c] ?? "")).length;

  const precios = titulos.flatMap((t, i) => (cabecera!.tipos[i] === "precio" ? [i] : []));
  let precio =
    precios.find((i) => /usd|\$|dolar|(?<!\p{L})ref(?!\p{L})/u.test(titulos[i])) ?? precios.find((i) => !OTRA_MONEDA.test(titulos[i])) ?? precios[0];
  let nombre: number | undefined;
  for (const palabra of PALABRAS_NOMBRE) {
    const i = titulos.findIndex((t, c) => cabecera!.tipos[c] === "nombre" && palabra.test(t) && esNombre(t));
    if (i >= 0) {
      nombre = i;
      break;
    }
  }
  const columna = (c: number) => datos.map((f) => (f.cells[c] ?? "").trim()).filter(Boolean);
  const cifras = cuenta((celda) => esCifra(celda) || OTRA_MONEDA.test(celda));
  // «Ref» solo vale como precio si trae cifras que no son numeración ni códigos, y si ninguna otra columna es más
  // claramente de precios.
  const ref = cabecera?.tipos.indexOf("ref") ?? -1;
  if (precio === undefined && ref >= 0) {
    const celdas = columna(ref);
    if (celdas.filter(esCifra).length * 2 > celdas.length && !esNumeracion(celdas) && !celdas.some((c) => /^0\d/.test(c))) {
      precio =
        Array.from({ length: ancho }, (_, c) => c).find((c) => {
          const otras = columna(c);
          return c !== ref && c !== nombre && otras.some((x) => MARCA_PRECIO.test(x)) && otras.filter(esCifra).length * 2 > otras.length;
        }) ?? ref;
    }
  }
  precio ??= mayor(ancho, (c) => (c === ref || esNumeracion(columna(c)) ? 0 : cifras(c)), nombre ?? -1);
  const conLetras = cuenta((celda) => /\p{L}/u.test(celda) && !esCifra(celda));
  nombre ??= mayor(ancho, (c) => (c === ref ? 0 : conLetras(c)), precio);
  return { encabezado, nombre, precio };
}

export function filasDe(filas: Renglon[], columnas: Columnas): Fila[] {
  return filas
    .slice(columnas.encabezado + 1)
    .map((f) => ({ line: f.line, nombre: f.cells[columnas.nombre] ?? "", precio: f.cells[columnas.precio] ?? "" }))
    .filter((f) => f.nombre.trim() || f.precio.trim());
}

/** Lo que puede delatar otra moneda: los títulos de encima, la cabecera del precio y el formato de sus celdas. */
export function textosDeMoneda(filas: Renglon[], { encabezado, precio }: Columnas): string[] {
  const titulos = encabezado < 0 ? [] : [...filas.slice(0, encabezado).flatMap((f) => f.cells), filas[encabezado].cells[precio] ?? ""];
  const formatos = filas.slice(encabezado + 1).map((f) => f.formatos?.[precio] ?? "");
  return [...new Set([...titulos, ...formatos])].filter((t) => t.trim());
}

/* ---------- Vista previa ---------- */

/** Sin espacios de más, sin la comilla que se antepone al exportar contra fórmulas y con el largo de la lista. */
export const nombreLimpio = (texto: string) =>
  texto.replace(/\s+/g, " ").trim().replace(/^'(?=[=@]|[+-](?!\d))/, "").slice(0, 80).trim();

/**
 * Compara el archivo con la lista actual. `elegidos` trae, por número de fila, la cifra confirmada de las ambiguas.
 * Si un tratamiento se repite en el archivo manda su última fila con precio.
 */
export function revisar(filas: Fila[], existentes: Servicio[], elegidos: Record<string, number> = {}) {
  const errores: { line: number; nombre: string; motivo: string }[] = [];
  const porNombre = new Map<string, { line: number; nombre: string; texto: string; precio: Exclude<Precio, { error: string }> }>();
  const anteriores: { line: number; nombre: string; k: string }[] = [];
  for (const fila of filas) {
    const nombre = nombreLimpio(fila.nombre);
    const precio = leerPrecio(fila.precio);
    const motivo = clave(nombre).startsWith("ejemplo:")
      ? "Es una fila de ejemplo de la plantilla."
      : nombre.length < 2
        ? "Falta el nombre del tratamiento."
        : "error" in precio
          ? precio.error
          : "";
    if (motivo || "error" in precio) {
      errores.push({ line: fila.line, nombre, motivo });
      continue;
    }
    const k = clave(nombre);
    const antes = porNombre.get(k);
    if (antes) anteriores.push({ line: antes.line, nombre: antes.nombre, k });
    porNombre.set(k, { line: fila.line, nombre, texto: fila.precio.trim(), precio });
  }

  const actuales = new Map<string, Servicio[]>();
  for (const s of existentes) {
    const k = clave(nombreLimpio(s.name));
    actuales.set(k, [...(actuales.get(k) ?? []), s]);
  }

  const nuevos: { line: number; nombre: string; cents: number }[] = [];
  const cambian: { line: number; nombre: string; antes: number; cents: number; ids: string[] }[] = [];
  const iguales: { line: number; nombre: string; cents: number }[] = [];
  const dudosas: { line: number; nombre: string; texto: string; opciones: number[]; elegido?: number }[] = [];
  for (const [k, { line, nombre, texto, precio }] of porNombre) {
    let cents: number | undefined;
    if ("cents" in precio) cents = precio.cents;
    else {
      cents = precio.opciones.find((c) => c === elegidos[line]);
      dudosas.push({ line, nombre, texto, opciones: precio.opciones, elegido: cents });
    }
    if (cents === undefined) continue;
    const hay = actuales.get(k);
    if (!hay) nuevos.push({ line, nombre, cents });
    else if (hay.some((s) => s.price_usd_cents === cents)) iguales.push({ line, nombre: hay[0].name, cents });
    else cambian.push({ line, nombre: hay[0].name, antes: hay[0].price_usd_cents, cents, ids: hay.map((s) => s.id) });
  }
  const repetidos = anteriores.map(({ line, nombre, k }) => ({ line, nombre, usada: porNombre.get(k)!.line }));
  const sinConfirmar = dudosas.filter((d) => d.elegido === undefined).length;
  return { nuevos, cambian, iguales, errores, dudosas, repetidos, sinGuardar: errores.length + sinConfirmar, sinConfirmar };
}

export const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
