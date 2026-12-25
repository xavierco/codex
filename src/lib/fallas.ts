/**
 * Registro de fallas de esta instalación. Lo que entra son formas cerradas (tipo, patrón de pantalla, código): nunca el
 * mensaje del error, lo escrito, una consulta con sus valores ni un nombre. Registrar nunca rompe ni frena a quien llama.
 */
import paquete from "../../package.json";
import { sql } from "./db";
import { PERMISOS } from "./permisos";

export type TipoFalla = "pantalla" | "servidor" | "version" | "tasa" | "correo" | "soporte" | "respaldo" | "base";
export type Falla = { tipo: TipoFalla; codigo: string; ruta?: string; clinicId?: string; userId?: string };

export const VERSION = paquete.version;
/** Tope de fallas distintas nuevas al día, para que nada llene la tabla. */
export const MAX_NUEVAS_DIA = 200;
const DIAS = 90;

const FORMA_CODIGO = /^[A-Za-z0-9_]{1,48}$/;
const PATRONES = [...new Set(Object.keys(PERMISOS).map((k) => k.slice(k.indexOf("/"))).filter((k) => k.startsWith("/")))];

/** El patrón de la app al que corresponde una ruta («/pacientes/abc» → «/pacientes/[id]»). Lo que no existe es «otra». */
export function rutaDe(ruta: unknown): string {
  if (typeof ruta !== "string" || !ruta) return "";
  const partes = ruta.split(/[?#]/)[0].split("/").filter((p) => p && !p.startsWith("("));
  if (partes[0] === "app") partes.shift();
  if (partes.at(-1) === "page" || partes.at(-1) === "route") partes.pop();
  const encajan = PATRONES.map((patron) => ({ patron, trozos: patron.split("/").filter(Boolean) })).filter(
    ({ trozos }) => trozos.length === partes.length && trozos.every((t, i) => t.startsWith("[") || t === partes[i]),
  );
  // Gana el más literal: «/pacientes/nuevo» antes que «/pacientes/[id]».
  const huecos = (t: string[]) => t.filter((x) => x.startsWith("[")).length;
  return encajan.sort((a, b) => huecos(a.trozos) - huecos(b.trozos))[0]?.patron ?? "otra";
}

/** Código de una forma cerrada: el del sistema o la base, el nombre de la clase o el número de Next. */
export function codigoDe(error: unknown): string {
  const e = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; name?: unknown; digest?: unknown };
  const code = String(e.code ?? "");
  if (/^(E[A-Z_]{2,40}|(UNABLE_|SELF_SIGNED|CERT_)[A-Z_]{0,40}|[0-9][0-9A-Z]{4}|[A-Z]{2}[0-9]{3})$/.test(code)) return code;
  const name = String(e.name ?? "");
  if (/^[A-Za-z]{1,40}Error$/.test(name)) return name;
  const digest = String(e.digest ?? "").split("@")[0];
  return /^\d{1,12}$/.test(digest) ? digest : "Error";
}

export async function anotarFalla({ tipo, codigo, ruta = "", clinicId = "", userId = "" }: Falla): Promise<void> {
  try {
    const clave = [clinicId, userId, tipo, ruta === "" ? "" : rutaDe(ruta), FORMA_CODIGO.test(codigo) ? codigo : "Error", VERSION];
    await sql(
      `insert into fallas (clinic_id, user_id, tipo, ruta, codigo, version)
       select $1::text, $2::text, $3::text, $4::text, $5::text, $6::text
       where (select count(*) from fallas where primera > now() - interval '1 day') < ${MAX_NUEVAS_DIA}
          or exists (select 1 from fallas where clinic_id=$1 and user_id=$2 and tipo=$3 and ruta=$4 and codigo=$5 and version=$6)
       on conflict (clinic_id, user_id, tipo, ruta, codigo, version) do update set ultima=now(), veces=fallas.veces+1`,
      clave,
    );
  } catch {
    // Sin base o sin tabla: la operación original sigue igual.
  }
}

export async function purgarFallas(): Promise<void> {
  await sql(`delete from fallas where ultima < now() - interval '${DIAS} days'`);
}
