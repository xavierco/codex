import https from "node:https";
import tls from "node:tls";
import { audit, User, UserError } from "./core";
import { Query, sql, transaction } from "./db";
import { parseRate } from "./money";
import { dateKey, isDateKey } from "./time";

/** Días que una tasa publicada sigue sirviendo (fines de semana y feriados largos). */
const MAX_AGE_DAYS = 5;

export type Rate = { rate_date: string; rate: string; source: "bcv" | "manual" };

/** La tasa que corresponde a un día: la última con fecha valor hasta ese día, si no está vieja. */
export async function rateFor(user: User, day: string, query: Query = sql): Promise<Rate | null> {
  const rows = await query<Rate>(
    `select to_char(rate_date,'YYYY-MM-DD') as rate_date, rate::text as rate, source from fx_rates
     where clinic_id=$1 and rate_date <= $2::date and rate_date >= $2::date - ${MAX_AGE_DAYS} order by rate_date desc limit 1`,
    [user.clinicId, day],
  );
  return rows[0] ?? null;
}

export function saveRate(user: User, day: string, value: string, source: Rate["source"] = "manual") {
  const rate = parseRate(value);
  if (!rate) throw new UserError("La tasa no es válida. Ejemplo: 948,4638");
  if (!isDateKey(day)) throw new UserError("La fecha de la tasa no es válida.");
  return transaction(async (query) => {
    await query(
      `insert into fx_rates (clinic_id, rate_date, rate, source, created_by) values ($1,$2,$3,$4,$5)
       on conflict (clinic_id, rate_date) do update set rate=$3, source=$4, created_by=$5, created_at=now()`,
      [user.clinicId, day, rate, source, user.id],
    );
    await audit(query, user, "tasa_guardada", "rate", day, `${rate} ${source}`);
  });
}

export function parseBcvPage(html: string): { rate: string; day: string } | null {
  const usd = /id="dolar"[\s\S]*?<strong[^>]*>\s*([\d.,]+)/.exec(html)?.[1];
  const day = /Fecha Valor:\s*<span[^>]*content="(\d{4}-\d{2}-\d{2})/.exec(html)?.[1];
  const rate = usd ? parseRate(usd) : null;
  return rate && day ? { rate, day } : null;
}

/**
 * El BCV entrega su certificado sin el intermedio: hace falta el almacén de certificados del sistema,
 * como hace el navegador. La verificación queda activa.
 */
function downloadBcv(): Promise<string> {
  const ca = [...tls.getCACertificates("default"), ...tls.getCACertificates("system")];
  return new Promise((resolve, reject) => {
    const request = https.get("https://www.bcv.org.ve/", { ca, signal: AbortSignal.timeout(20_000) }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error(`El BCV respondió ${response.statusCode}`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 3_000_000) request.destroy(new Error("La página del BCV es demasiado grande"));
        else chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      response.on("error", reject);
    });
    request.on("error", reject);
  });
}

/** Lee la tasa de la portada del BCV. Solo se consulta cuando alguien pulsa el botón. */
export async function fetchBcvRate(user: User) {
  let found: ReturnType<typeof parseBcvPage> = null;
  try {
    found = parseBcvPage(await downloadBcv());
  } catch (error) {
    console.error("No se pudo consultar el BCV:", error);
  }
  if (!found) throw new UserError("No se pudo leer la tasa en la página del BCV. Escríbala a mano.");
  await saveRate(user, found.day, found.rate, "bcv");
  return { ...found, future: found.day > dateKey() };
}
