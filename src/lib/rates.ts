import https from "node:https";
import tls from "node:tls";
import { BCV_INTERMEDIATE_CA } from "./bcv-ca";
import { parseBcvXls } from "./bcv-xls";
import { audit, User, UserError } from "./core";
import { anotarFalla, codigoDe } from "./fallas";
import { Query, sql, transaction } from "./db";
import { formatRate, parseRate } from "./money";
import { addDays, dateKey, formatDate, isDateKey } from "./time";

/**
 * Días que una tasa publicada sigue sirviendo (fines de semana y feriados). En las 599 fechas valor de julio 2024 a
 * diciembre 2026 el hueco más largo es de 4 días (Carnaval, Semana Santa, Navidad); 5 cubre además un lunes bancario
 * pegado. Más margen solo serviría para usar una tasa vieja sin avisar.
 */
const MAX_AGE_DAYS = 5;
const HISTORIA_DIAS = 10;
const BCV = "https://www.bcv.org.ve/";

export type Rate ={ rate_date: string; rate: string; source: "bcv" | "manual" };

/** La tasa que corresponde a un día: la última con fecha valor hasta ese día, si no está vieja. */
export async function rateFor(user: User, day: string, query: Query = sql): Promise<Rate | null> {
  const rows = await query<Rate>(
    `select to_char(rate_date,'YYYY-MM-DD') as rate_date, rate::text as rate, source from fx_rates
     where clinic_id=$1 and rate_date <= $2::date and rate_date >= $2::date - ${MAX_AGE_DAYS} order by rate_date desc limit 1`,
    [user.clinicId, day],
  );
  return rows[0] ?? null;
}

/** La próxima publicada (fecha valor posterior al día), si la hay. */
export async function siguienteTasa(user: User, day: string, query: Query = sql): Promise<Rate | null> {
  const [n] = await query<Rate>(
    `select to_char(rate_date,'YYYY-MM-DD') as rate_date, rate::text as rate, source from fx_rates where clinic_id=$1 and rate_date > $2::date and rate_date <= $2::date + ${MAX_AGE_DAYS + 2} order by rate_date limit 1`,
    [user.clinicId, day],
  );
  return n ?? null;
}

export type TasaDia = { valor: string; siguiente: string; aviso: string };

/** Lo que va en el campo de la tasa para un día. Una con fecha valor posterior solo se ofrece, nunca se usa sola. */
export async function tasaDelDia(user: User, day: string, query: Query = sql): Promise<TasaDia> {
  const vigente = await rateFor(user, day, query);
  if (vigente) return { valor: formatRate(vigente.rate), siguiente: "", aviso: "" };
  const n = await siguienteTasa(user, day, query);
  const corto = (d: string) => formatDate(d).slice(0, 5);
  const publicada = n && `${n.source === "bcv" ? "El BCV ya publicó la" : "Hay una escrita a mano"} del ${corto(n.rate_date)}: ${formatRate(n.rate)}.`;
  return { valor: "", siguiente: n ? formatRate(n.rate) : "", aviso: `No hay tasa guardada para el ${corto(day)}. ${publicada || "Escríbala o actualícela en Caja."}` };
}

/** Fecha valor de la tasa con la que se guardó algo, para la bitácora. */
export async function fechaValorDe(user: User, rate: string, day: string, query: Query): Promise<string> {
  const [f] = await query<{ rate_date: string }>(
    `select to_char(rate_date,'YYYY-MM-DD') as rate_date from fx_rates where clinic_id=$1 and rate=$2::numeric and rate_date <= $3::date + ${MAX_AGE_DAYS + 2} order by rate_date desc limit 1`,
    [user.clinicId, rate, day],
  );
  return `tasa ${formatRate(rate)} ${f ? `fecha valor ${f.rate_date}` : "escrita a mano"}`;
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
 * El BCV entrega su certificado sin el intermedio y el navegador lo consigue por su cuenta; Node no,
 * así que se lo damos (bcv-ca.ts). La verificación queda activa. Si el BCV cambia de autoridad
 * certificadora habrá que actualizar ese archivo.
 */
function downloadBcv(ruta = ""): Promise<Buffer> {
  const ca = [...tls.getCACertificates("default"), ...tls.getCACertificates("system"), BCV_INTERMEDIATE_CA];
  return new Promise((resolve, reject) => {
    const request = https.get(BCV + ruta, { ca, signal: AbortSignal.timeout(20_000) }, (response) => {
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
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", reject);
    });
    request.on("error", reject);
  });
}

/**
 * Guarda en cada consultorio la tasa leída por la tarea automática. A diferencia de saveRate, nunca
 * pisa una escrita a mano. Queda a nombre del odontólogo porque la base exige un usuario.
 */
export function saveAutoRate({ day, rate }: { day: string; rate: string }): Promise<number> {
  return transaction(async (query) => {
    const saved = await query<{ clinicId: string; id: string }>(
      `insert into fx_rates (clinic_id, rate_date, rate, source, created_by)
       select distinct on (clinic_id) clinic_id, $1::date, $2::numeric, 'bcv', id from users
       where role='odontologo' order by clinic_id, active desc, created_at
       on conflict (clinic_id, rate_date) do update set rate=excluded.rate, created_by=excluded.created_by, created_at=now()
         where fx_rates.source='bcv' and fx_rates.rate <> excluded.rate
       returning clinic_id as "clinicId", created_by as id`,
      [day, rate],
    );
    for (const user of saved) await audit(query, user as User, "tasa_automatica", "rate", day, `${rate} bcv`);
    return saved.length;
  });
}

/** El archivo trimestral (a = enero a marzo…) con las operaciones de ese día. */
const archivoDe = (day: string) => `sites/default/files/EstadisticasGeneral/2_1_2${"abcd"[Math.floor((Number(day.slice(5, 7)) - 1) / 3)]}${day.slice(2, 4)}_smc.xls`;

/**
 * Completa las tasas de los últimos días con el histórico oficial del BCV (una instalación nueva o que estuvo apagada
 * no las tiene). Solo añade las que faltan: nunca pisa una guardada, sea a mano o automática.
 */
export async function rellenarHistoria(hoy = dateKey(), descargar: (ruta: string) => Promise<Buffer> = downloadBcv): Promise<number> {
  const desde = addDays(hoy, -HISTORIA_DIAS);
  const tasas: { day: string; rate: string }[] = [];
  for (const ruta of new Set([archivoDe(addDays(hoy, -HISTORIA_DIAS - 5)), archivoDe(hoy)])) {
    try {
      tasas.push(...parseBcvXls(await descargar(ruta)).filter((t) => t.day >= desde));
    } catch (error) {
      console.error("No se pudo leer el histórico del BCV:", error instanceof Error ? error.message : "");
      void anotarFalla({ tipo: "tasa", codigo: codigoDe(error) });
    }
  }
  if (!tasas.length) return 0;
  return transaction(async (query) => {
    let nuevas = 0;
    for (const { day, rate } of tasas) {
      const saved = await query<{ clinicId: string; id: string }>(
        `insert into fx_rates (clinic_id, rate_date, rate, source, created_by)
         select distinct on (clinic_id) clinic_id, $1::date, $2::numeric, 'bcv', id from users
         where role='odontologo' order by clinic_id, active desc, created_at
         on conflict (clinic_id, rate_date) do nothing returning clinic_id as "clinicId", created_by as id`,
        [day, rate],
      );
      for (const user of saved) await audit(query, user as User, "tasa_historica", "rate", day, `${rate} bcv`);
      nuevas += saved.length;
    }
    return nuevas;
  });
}

/** Si a algún consultorio le falta la tasa con fecha valor de hoy. */
async function faltaHoy(): Promise<boolean> {
  const rows = await sql("select 1 from users u where u.role='odontologo' and not exists (select 1 from fx_rates f where f.clinic_id=u.clinic_id and f.rate_date=$1::date) limit 1", [dateKey()]);
  return rows.length > 0;
}

/** La misma vuelta del reloj, también para el autodiagnóstico: nunca pisa una tasa escrita a mano. */
export async function updateRate() {
  const found = parseBcvPage((await downloadBcv()).toString("utf8"));
  if (!found) throw new Error("No se pudo leer la tasa en la página del BCV");
  const saved = await saveAutoRate(found);
  console.log(`Tasa BCV automática: ${found.rate} fecha valor ${found.day}, guardada en ${saved} consultorio(s).`);
}

const scheduler = globalThis as unknown as { __odontoRateTimer?: boolean };

const CADA_CONSULTA = 30 * 60_000;
// El histórico baja archivos .xls: como mucho cada 3 horas (con un minuto de holgura para que caiga en la sexta vuelta).
const CADA_HISTORICO = 3 * 3_600_000 - 60_000;

/** Consulta la portada del BCV al arrancar y cada 30 minutos. Un fallo solo queda en el registro. */
export function startRateScheduler() {
  if (scheduler.__odontoRateTimer) return;
  scheduler.__odontoRateTimer = true;
  let ocupado = false;
  let historico = -Infinity;
  const tick = async () => {
    if (ocupado) return; // la vuelta anterior no ha terminado
    ocupado = true;
    try {
      await updateRate().catch((error) => {
        console.error("No se pudo actualizar la tasa del BCV:", error);
        void anotarFalla({ tipo: "tasa", codigo: codigoDe(error) });
      });
      if (Date.now() - historico >= CADA_HISTORICO && (await faltaHoy())) {
        historico = Date.now();
        console.log(`Histórico del BCV: ${await rellenarHistoria()} tasa(s) añadida(s).`);
      }
    } catch (error) {
      console.error("No se pudo completar el histórico del BCV:", error instanceof Error ? error.message : "");
      void anotarFalla({ tipo: "tasa", codigo: codigoDe(error) });
    } finally {
      ocupado = false;
    }
  };
  // El intervalo cuenta desde la primera vuelta, no desde el arranque.
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), CADA_CONSULTA).unref();
  }, 5_000).unref();
}

/** Lee la tasa de la portada del BCV cuando alguien pulsa el botón. */
export async function fetchBcvRate(user: User) {
  let found: ReturnType<typeof parseBcvPage> = null;
  try {
    found = parseBcvPage((await downloadBcv()).toString("utf8"));
  } catch (error) {
    console.error("No se pudo consultar el BCV:", error);
    void anotarFalla({ tipo: "tasa", codigo: codigoDe(error), clinicId: user.clinicId });
  }
  if (!found) throw new UserError("No se pudo leer la tasa en la página del BCV. Escríbala a mano.");
  await saveRate(user, found.day, found.rate, "bcv");
  // La publicada suele ser la del próximo día hábil: se completan también las anteriores.
  await rellenarHistoria().catch(() => 0);
  return { ...found, future: found.day > dateKey() };
}
