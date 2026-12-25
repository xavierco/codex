import { listServices, lockPrices } from "./billing";
import { audit, newId, User, UserError } from "./core";
import { transaction } from "./db";
import { guardFormula, parseCsv, parseXlsxSheets, toCsv } from "./patient-io";
import { requireAdmin } from "./permisos";
import { Fila, MAX_PRECIOS, monedaAjena, numeroCanonico, Renglon, revisar, Servicio } from "./precios";
import { decodeCsv } from "./upload";
import { buildXlsx } from "./xlsx";

/** `filas` queda en null si la hoja es demasiado grande o no se puede leer. */
export type Hoja = { nombre: string; filas: Renglon[] | null };

/** Con títulos encima, la primera línea no sirve para saber el separador: gana el que aparece en más líneas. */
function separador(texto: string): string {
  const lineas = texto.split(/\r\n|\n|\r/).slice(0, 40).map((l) => l.replace(/"[^"]*"/g, ""));
  let mejor = ";";
  let veces = 0;
  for (const s of [";", "\t", ","]) {
    const n = lineas.filter((l) => l.includes(s)).length;
    if (n > veces) [mejor, veces] = [s, n];
  }
  return mejor;
}

/** Las hojas con datos del archivo, en su orden. */
export function leerLibro(bytes: Buffer, xlsx: boolean): Hoja[] {
  let tablas: { name: string; table: string[][] | null; formats?: Record<number, Record<number, string>> }[];
  if (xlsx) tablas = parseXlsxSheets(bytes, numeroCanonico);
  else {
    const texto = decodeCsv(bytes);
    tablas = [{ name: "", table: parseCsv(texto, separador(texto), true) }];
  }
  const hojas = tablas.flatMap(({ name, table, formats }): Hoja[] => {
    const filas = table?.flatMap((cells, i): Renglon[] => {
      if (!cells.some((c) => c?.trim())) return [];
      // Solo interesan los formatos de celda que no son dólares.
      const ajenos = Object.entries(formats?.[i] ?? {}).filter(([, f]) => monedaAjena([f]));
      return [{ line: i + 1, cells: cells.slice(0, 30).map((c) => (c ?? "").slice(0, 200)), ...(ajenos.length && { formatos: Object.fromEntries(ajenos) }) }];
    });
    if (filas && !filas.length) return [];
    return [{ nombre: name, filas: filas && filas.length <= MAX_PRECIOS ? filas : null }];
  });
  if (!hojas.length) throw new UserError("El archivo está vacío.");
  if (hojas.every((h) => !h.filas)) throw new UserError(`El archivo tiene demasiadas filas. El máximo es ${MAX_PRECIOS}.`);
  return hojas;
}

/* ---------- Plantilla y exportación ---------- */

export const CABECERA_PRECIOS = ["Tratamiento", "Precio USD"];
export const PLANTILLA_PRECIOS = [
  { name: "Ejemplo: Consulta", price_usd_cents: 2000 },
  { name: "Ejemplo: Limpieza dental", price_usd_cents: 3500 },
  { name: "Ejemplo: Resina simple", price_usd_cents: 4550 },
];

type Precios = { name: string; price_usd_cents: number }[];

export const preciosXlsx = (lista: Precios) =>
  buildXlsx([{ name: "Precios", header: CABECERA_PRECIOS, rows: lista.map((s) => [guardFormula(s.name), { money: s.price_usd_cents }]) }]);

export const preciosCsv = (lista: Precios) =>
  toCsv(CABECERA_PRECIOS, lista.map((s) => [s.name, (s.price_usd_cents / 100).toFixed(2).replace(".", ",")]));

export async function exportarPrecios(user: User): Promise<Servicio[]> {
  requireAdmin(user);
  const lista = await listServices(user);
  await transaction((query) => audit(query, user, "exportar_precios", "service", "", String(lista.length)));
  return lista;
}

/* ---------- Importación ---------- */

export type Importacion = { filas: Fila[]; elegidos: Record<string, number>; textos: string[]; enDolares: boolean };

/**
 * Vuelve a validar todo contra la lista actual y guarda en una sola transacción. Nunca quita tratamientos ni toca cobros.
 * El candado por consultorio hace que un segundo envío encuentre todo igual.
 */
export function guardarPrecios(user: User, { filas, elegidos, textos, enDolares }: Importacion) {
  requireAdmin(user);
  if (filas.length > MAX_PRECIOS) throw new UserError(`El máximo es ${MAX_PRECIOS} filas por archivo.`);
  if (monedaAjena(textos) && !enDolares) throw new UserError("Confirme que las cifras están en dólares: la lista no convierte otras monedas.");
  return transaction(async (query) => {
    await lockPrices(query, user);
    const actuales = await query<Servicio>("select id, name, price_usd_cents from services where clinic_id=$1 and active order by name", [user.clinicId]);
    const r = revisar(filas, actuales.map((s) => ({ ...s, price_usd_cents: Number(s.price_usd_cents) })), elegidos);
    for (const n of r.nuevos) {
      await query("insert into services (id, clinic_id, name, price_usd_cents) values ($1,$2,$3,$4)", [newId("srv"), user.clinicId, n.nombre, n.cents]);
    }
    for (const c of r.cambian) {
      await query("update services set price_usd_cents=$3 where clinic_id=$1 and id = any($2)", [user.clinicId, c.ids, c.cents]);
    }
    const hecho = { agregados: r.nuevos.length, actualizados: r.cambian.length, sinGuardar: r.sinGuardar };
    await audit(query, user, "importar_precios", "service", "", `${hecho.agregados} agregados, ${hecho.actualizados} actualizados`);
    return hecho;
  });
}
