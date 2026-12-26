/**
 * Autodiagnóstico: al abrir el chat se revisa la instalación sin IA ni gasto, con tope de tiempo por revisión. Solo se
 * dice «reportada» si la solicitud existe, y nunca «todo funciona» de lo que no se pudo comprobar.
 */
import { randomBytes } from "node:crypto";
import { statfs } from "node:fs/promises";
import { audit, newId, type User } from "@/lib/core";
import { sql, transaction } from "@/lib/db";
import { codigoDe, rutaDe, VERSION } from "@/lib/fallas";
import { CONTACTO, correoActivo } from "@/lib/mail";
import { PERMISOS, puede, type Clave } from "@/lib/permisos";
import { rateFor, updateRate } from "@/lib/rates";
import { addDays, dateKey, formatDay, formatTime } from "@/lib/time";
import { version } from "@/lib/version";
import { conocidaDe, yaCorregida } from "./conocidas";
import { contextoDe } from "./contexto";
import type { PreguntaEstado } from "./preguntas";

export type Estado = "bien" | "mal" | "apagado" | "sin_comprobar";
export type Revision = { id: string; nombre: string; estado: Estado };
export type Diagnostico = { texto: string; estado: "bien" | "mal" | "sin_comprobar"; claves: string[]; chatId?: string; actualizar?: true };

const TOPE_MS = 3000;
const ESPERA_TASA_MS = 4000;
const CADA_INTENTO_TASA_MS = 10 * 60_000;
const MIN_LIBRE = 200 * 1024 * 1024;
/** Solicitudes que puede abrir solo, por consultorio y día: una falla repetida no hace una lluvia. */
export const MAX_AUTOMATICAS_DIA = 5;

const NOMBRES: Record<string, string> = {
  base: "la base de datos", archivos: "el guardado de archivos", tasa: "la tasa del BCV", correo: "el correo",
  respaldo: "la copia de seguridad", version: "la versión de tu pantalla",
};

class TopeError extends Error {
  override name = "TopeError";
}

function conTope<T>(promesa: Promise<T>, ms: number): Promise<T> {
  let reloj: ReturnType<typeof setTimeout>;
  return Promise.race([promesa, new Promise<never>((_, no) => (reloj = setTimeout(() => no(new TopeError()), ms)))]).finally(() => clearTimeout(reloj));
}

/** `alFallar`: qué significa que la revisión reviente; si no contesta a tiempo siempre es «sin comprobar». */
export async function revisar(id: string, f: () => Promise<Estado>, { alFallar = "sin_comprobar" as Estado, ms = TOPE_MS } = {}): Promise<Revision> {
  const nombre = NOMBRES[id];
  try {
    return { id, nombre, estado: await conTope(f(), ms) };
  } catch (error) {
    return { id, nombre, estado: error instanceof TopeError ? "sin_comprobar" : alFallar };
  }
}

async function fallaReciente(tipo: string): Promise<boolean> {
  return (await sql("select 1 from fallas where tipo=$1 and ultima > now() - interval '60 minutes' limit 1", [tipo])).length > 0;
}

/** Libre en el disco de los datos; con Postgres los datos están en otro contenedor. */
async function sinDisco(): Promise<boolean> {
  const dir = process.env.DATA_DIR || "data/pg";
  if (process.env.DATABASE_URL || dir === "memory") return false;
  const s = await statfs(dir);
  return s.bavail * s.bsize < MIN_LIBRE;
}

const correo = () => revisar("correo", async () => (!correoActivo() ? "apagado" : (await fallaReciente("correo")) ? "mal" : "bien"));

const respaldo = (clinicId?: string) =>
  revisar("respaldo", async () => {
    const filas = await sql<{ last_error: string | null }>("select last_error from backup_config where $1::text is null or clinic_id=$1", [clinicId ?? null]);
    return !filas.length ? "apagado" : filas.some((f) => f.last_error) ? "mal" : "bien";
  });

let ultimoIntentoTasa = 0;
export const olvidarIntentoTasa = () => void (ultimoIntentoTasa = 0);

async function revisiones(user: User, v: unknown, traerTasa: () => Promise<unknown>): Promise<{ lista: Revision[]; tasaArreglada: boolean }> {
  let tasaArreglada = false;
  const lista = await Promise.all([
    ...(v === null ? [] : [revisar("version", async () => (version() === "dev" ? "bien" : typeof v !== "string" || !v ? "sin_comprobar" : v === version() ? "bien" : "mal"))]),
    revisar("base", async () => {
      await sql("insert into latido (id, at, dato) values (1, now(), ''::bytea) on conflict (id) do update set at=now()");
      return "bien";
    }, { alFallar: "mal" }),
    revisar("archivos", async () => {
      const dato = randomBytes(2048);
      const [f] = await sql<{ igual: boolean }>(
        "insert into latido (id, at, dato) values (2, now(), $1) on conflict (id) do update set at=now(), dato=excluded.dato returning dato = $1 as igual",
        [dato],
      );
      return f.igual && !(await sinDisco()) ? "bien" : "mal";
    }, { alFallar: "mal" }),
    // Quien no ve dinero no oye de la tasa ni de la copia.
    ...(puede(user, "fetchRateAction")
      ? [revisar("tasa", async () => {
          if (await rateFor(user, dateKey())) return "bien";
          // Falta: se vuelve a pedir por el camino de siempre (no pisa una escrita a mano), como mucho cada 10 minutos.
          if (Date.now() - ultimoIntentoTasa > CADA_INTENTO_TASA_MS) {
            ultimoIntentoTasa = Date.now();
            await conTope(traerTasa(), ESPERA_TASA_MS).catch(() => {});
            if (await rateFor(user, dateKey())) return ((tasaArreglada = true), "bien");
          }
          return "mal";
        }, { ms: ESPERA_TASA_MS + TOPE_MS })]
      : []),
    correo(),
    ...(puede(user, "uploadLogoAction") ? [respaldo(user.clinicId)] : []),
  ]);
  return { lista, tasaArreglada };
}

type Hallazgo = { clave: string; nombre: string; frase?: string };
type Anotada = { tipo: string; ruta: string; codigo: string; version: string };

/** Errores de pantalla o del servidor de ESTA persona en las últimas 24 h, salvo los de una solicitud ya resuelta. */
async function propias(user: User): Promise<{ activas: Hallazgo[]; corregidas: string[] }> {
  const filas = await sql<Anotada>(
    `select tipo, ruta, codigo, version from fallas f where clinic_id=$1 and user_id=$2 and tipo in ('pantalla','servidor')
     and ultima > now() - interval '24 hours'
     and ultima > coalesce((select max(resolved_at) from support_tickets t where t.clinic_id=$1 and t.falla = f.tipo || ':' || f.ruta || ':' || f.codigo), '-infinity')
     order by ultima desc limit 5`,
    [user.clinicId, user.id],
  );
  const activas: Hallazgo[] = [];
  const corregidas: string[] = [];
  for (const f of filas) {
    const conocida = conocidaDe(f);
    if (yaCorregida(conocida, f.version, VERSION)) corregidas.push(conocida!.frase);
    else if (f.version === VERSION) {
      const pantalla = f.ruta && f.ruta !== "otra" ? contextoDe(f.ruta, null).pantalla : undefined;
      const nombre = pantalla ? `la pantalla «${pantalla}»` : "una pantalla";
      if (!activas.some((a) => a.nombre === nombre)) activas.push({ clave: `${f.tipo}:${f.ruta}:${f.codigo}`, nombre, frase: conocida?.frase });
    }
  }
  return { activas: activas.slice(0, 2), corregidas };
}

/** La frase conocida de la última falla de ese tipo, si la hay. */
async function fraseDe(tipo: string): Promise<string | undefined> {
  const [f] = await sql<Anotada>("select tipo, ruta, codigo, version from fallas where tipo=$1 and ultima > now() - interval '24 hours' order by ultima desc limit 1", [tipo]);
  return f ? conocidaDe(f)?.frase : undefined;
}

type Reporte = { numero: string; propia: boolean; chatId: string | null };

/** Una solicitud por falla: si hay una abierta se suma a ella. null = no se pudo registrar. */
async function reportar(user: User, h: Hallazgo, chatId: string | null): Promise<Reporte | null> {
  try {
    return await transaction(async (q) => {
      await q("select id from clinics where id=$1 for no key update", [user.clinicId]); // dos personas a la vez: una sola
      const [abierta] = await q<{ id: string; numero: string; user_id: string; chat_id: string | null }>(
        "select id, numero, user_id, chat_id from support_tickets where clinic_id=$1 and falla=$2 and status <> 'resuelto' order by created_at limit 1",
        [user.clinicId, h.clave],
      );
      if (abierta) {
        const propia = abierta.user_id === user.id;
        if (!propia) await q("update support_tickets set summary = summary || $2 where id=$1 and position($2 in summary) = 0", [abierta.id, "\n+ También le ocurre a otra persona del consultorio"]);
        return { numero: abierta.numero, propia, chatId: propia ? abierta.chat_id : null };
      }
      const [{ n }] = await q<{ n: number }>("select count(*)::int as n from support_tickets where clinic_id=$1 and falla is not null and created_at > now() - interval '24 hours'", [user.clinicId]);
      if (n >= MAX_AUTOMATICAS_DIA) return null;
      // En la conversación de la persona, salvo que ahí ya haya otra solicitud sin cerrar.
      const libre = chatId && (await q(
        "select 1 from support_chats c where c.id=$1 and c.user_id=$2 and c.clinic_id=$3 and not exists (select 1 from support_tickets t where t.chat_id=c.id and t.status <> 'resuelto')",
        [chatId, user.id, user.clinicId],
      )).length;
      const chat = libre ? chatId! : newId("sop");
      if (!libre) await q("insert into support_chats (id, clinic_id, user_id) values ($1,$2,$3)", [chat, user.clinicId, user.id]);
      const id = newId("tkt");
      const [{ numero }] = await q<{ numero: string }>(
        "insert into support_tickets (id, chat_id, clinic_id, user_id, category, summary, falla) values ($1,$2,$3,$4,'error',$5,$6) returning numero",
        [id, chat, user.clinicId, user.id, `Detectada sola al abrir el chat\nFalla: ${h.nombre} (${h.clave})\nCitadent ${VERSION}`, h.clave],
      );
      await audit(q, user, "soporte.ticket", "support_ticket", id, "automatica");
      return { numero, propia: true, chatId: chat };
    });
  } catch (error) {
    console.error("autodiagnóstico: no se pudo registrar la solicitud", codigoDe(error));
    return null;
  }
}

const lista = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}`);

export async function diagnosticar(user: User, { v, chatId = null, traerTasa = updateRate }: { v?: unknown; chatId?: string | null; traerTasa?: () => Promise<unknown> } = {}): Promise<Diagnostico> {
  const { lista: revisadas, tasaArreglada } = await revisiones(user, v, traerTasa);
  const vieja = revisadas.some((r) => r.id === "version" && r.estado === "mal");
  const malas: Hallazgo[] = [];
  for (const r of revisadas) {
    if (r.estado === "mal" && r.id !== "version") malas.push({ clave: r.id, nombre: r.nombre, frase: await fraseDe(r.id).catch(() => undefined) });
  }
  const anotadas = await conTope(propias(user), TOPE_MS).catch(() => null);
  malas.push(...(anotadas?.activas ?? []));
  const sinComprobar = revisadas.filter((r) => r.estado === "sin_comprobar").map((r) => r.nombre);
  if (!anotadas) sinComprobar.push("las fallas recientes");

  const reportes: { h: Hallazgo; r: Reporte | null }[] = [];
  let destino: string | null = null; // la conversación donde quedó la solicitud
  for (const h of malas) {
    const r = await reportar(user, h, destino ?? chatId);
    destino ??= r?.chatId ?? null;
    reportes.push({ h, r });
  }

  const partes: string[] = [];
  if (vieja) partes.push("Tu pantalla es de antes de la última actualización: pulsa «Actualizar».");
  // Se cuentan aparte las propias, las que ya tenía otro del consultorio y las que no se pudieron registrar.
  const grupo = (f: (x: (typeof reportes)[number]) => boolean) => {
    const g = reportes.filter(f);
    return { n: g.length, en: `${g.length > 1 ? "fallas" : "una falla"} en ${lista(g.map((x) => x.h.nombre))}`, numeros: [...new Set(g.map((x) => x.r?.numero))] };
  };
  const mias = grupo((x) => Boolean(x.r?.propia));
  const ajenas = grupo((x) => x.r?.propia === false);
  const sueltas = grupo((x) => !x.r);
  const frases = [...new Set([...malas.map((h) => h.frase), ...(anotadas?.corregidas ?? [])].filter(Boolean))] as string[];
  if (mias.n) partes.push(`Detecté ${mias.en} y ya ${mias.n > 1 ? "quedaron reportadas" : "quedó reportada"}.`);
  if (ajenas.n) {
    partes.push(`Detecté ${ajenas.en}; tu consultorio ya ${ajenas.n > 1 ? "las" : "la"} tiene ${ajenas.n > 1 ? "reportadas" : "reportada"} (${ajenas.numeros.length > 1 ? "solicitudes" : "solicitud"} n.º ${lista(ajenas.numeros as string[])}).`);
  }
  if (sueltas.n) partes.push(`Detecté ${sueltas.en}, pero no pude registrar la solicitud. Si te afecta, escribe a ${CONTACTO}.`);
  partes.push(...frases);
  if (tasaArreglada) partes.push("La tasa BCV estaba atrasada y ya la actualicé.");
  if (sinComprobar.length) partes.push(`${malas.length || vieja ? "Tampoco" : "No encontré fallas, pero no"} pude comprobar ${lista(sinComprobar)}.`);
  const estado = malas.length || vieja ? "mal" : sinComprobar.length ? "sin_comprobar" : "bien";
  if (estado === "bien") partes.unshift("Revisé la plataforma y todo funciona.");
  if (mias.n) partes.push(`Si es por ${mias.n > 1 ? "alguna de ellas" : "eso"}, te aviso aquí cuando esté lista. ¿O es otra cosa?`);
  else partes.push(malas.length ? "¿O es otra cosa?" : "¿En qué te ayudo?");

  return {
    texto: partes.join(" "),
    estado,
    claves: [...(vieja ? ["version"] : []), ...malas.map((h) => h.clave)].sort(),
    ...(destino ? { chatId: destino } : {}),
    ...(vieja ? { actualizar: true as const } : {}),
  };
}

export type Registro = {
  nombre: string;
  /** Nombre de la pantalla, si la falla es de una. */
  pantalla?: string;
  veces: number;
  ultima: Date;
  estado: "corregida" | "revisando" | "no_repetida";
};

const DIAS_HISTORIA = 7;
const SERVICIOS: Record<string, string> = {
  tasa: "la tasa del BCV", correo: "el correo", respaldo: "la copia de seguridad", soporte: "el chat de soporte", base: "la base de datos",
};

/** Lo que esta persona puede saber de la última semana: lo suyo, lo de su consultorio y lo general. Nunca de quién fue. */
export async function registroReciente(user: User): Promise<Registro[]> {
  const filas = await sql<Anotada & { veces: number; ultima: Date; propia: boolean }>(
    `select tipo, ruta, codigo, version, user_id = $2 as propia, sum(veces)::int as veces, max(ultima) as ultima from fallas
     where clinic_id in ($1, '') and tipo <> 'version' and ultima > now() - interval '${DIAS_HISTORIA} days'
     group by tipo, ruta, codigo, version, user_id = $2`,
    [user.clinicId, user.id],
  );
  const solicitudes = await sql<{ falla: string; abierta: boolean; resuelta_at: Date | null }>(
    `select falla, status <> 'resuelto' as abierta, resolved_at as resuelta_at from support_tickets
     where clinic_id=$1 and falla is not null and (status <> 'resuelto' or resolved_at > now() - interval '${DIAS_HISTORIA} days')`,
    [user.clinicId],
  );
  const puedeVer = (f: (typeof filas)[number]) =>
    f.tipo === "tasa" ? puede(user, "fetchRateAction")
      : f.tipo === "respaldo" ? puede(user, "uploadLogoAction")
        : f.propia || !(f.ruta in PERMISOS) || puede(user, f.ruta as Clave);
  const grupos = new Map<string, Registro & { claves: Set<string>; corregidas: boolean }>();
  for (const f of filas.filter(puedeVer)) {
    const pantalla = f.ruta && f.ruta !== "otra" ? contextoDe(f.ruta, null).pantalla : undefined;
    const nombre = SERVICIOS[f.tipo] ?? (pantalla ? `la pantalla «${pantalla}»` : f.ruta.startsWith("/api/") ? "una descarga o un servicio de la app" : "una pantalla");
    const g = grupos.get(nombre) ?? { nombre, pantalla: SERVICIOS[f.tipo] ? undefined : pantalla, veces: 0, ultima: new Date(0), estado: "no_repetida" as const, claves: new Set<string>(), corregidas: true };
    g.veces += f.veces;
    if (new Date(f.ultima) > g.ultima) g.ultima = new Date(f.ultima);
    g.claves.add(f.tipo).add(`${f.tipo}:${f.ruta}:${f.codigo}`);
    g.corregidas &&= yaCorregida(conocidaDe(f), f.version, VERSION);
    grupos.set(nombre, g);
  }
  return [...grupos.values()]
    .map(({ claves, corregidas, ...g }) => {
      const suyas = solicitudes.filter((s) => claves.has(s.falla));
      // Corregida solo si lo dice la base de conocidas o la solicitud se resolvió después de la última vez.
      const resuelta = corregidas || suyas.some((s) => !s.abierta && s.resuelta_at && new Date(s.resuelta_at) >= g.ultima);
      return { ...g, estado: resuelta ? ("corregida" as const) : suyas.some((s) => s.abierta) ? ("revisando" as const) : ("no_repetida" as const) };
    })
    .sort((a, b) => b.ultima.getTime() - a.ultima.getTime() || a.nombre.localeCompare(b.nombre));
}

export function cuando(fecha: Date, ahora: Date = new Date()): string {
  const dia = dateKey(fecha);
  const hoy = dateKey(ahora);
  return `${dia === hoy ? "hoy" : dia === addDays(hoy, -1) ? "ayer" : `el ${formatDay(dia).replace(",", "")}`} a las ${formatTime(fecha)}`;
}

const VECES = ["", "una vez", "dos veces", "tres veces"];
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function lineaDe(r: Registro): string {
  const veces = VECES[r.veces] ?? `${r.veces} veces`;
  const estado = r.estado === "corregida" ? "Ya está corregido." : r.estado === "revisando" ? "Lo estamos revisando." : "No se ha repetido desde entonces.";
  return `${mayuscula(r.nombre)}: falló ${veces}, ${r.veces > 1 ? "la última " : ""}${cuando(r.ultima).replace(/\.$/, "")}. ${estado}`;
}

/** «Desde el 25 de diciembre…» mientras el registro lleve menos de una semana instalado. */
async function periodo(): Promise<string> {
  const [m] = await sql<{ applied_at: Date }>("select applied_at from schema_migrations where name='027_fallas.sql' and applied_at > now() - interval '7 days'");
  return m ? `Desde el ${formatDay(dateKey(new Date(m.applied_at))).replace(",", "")}, cuando empezó el registro,` : "En los últimos 7 días";
}

/** «¿Algún problema recientemente?»: la revisión de ahora más el registro. Sin IA. */
export async function estadoParaChat(user: User, chatId: string, tipo: PreguntaEstado, traerTasa: () => Promise<unknown> = updateRate): Promise<string> {
  const { lista: revisadas, tasaArreglada } = await revisiones(user, null, traerTasa);
  const malas = revisadas.filter((r) => r.estado === "mal");
  const sinComprobar = revisadas.filter((r) => r.estado === "sin_comprobar").map((r) => r.nombre);
  // Lo que falla ahora queda reportado igual que al abrir el chat (una solicitud por falla).
  const reportes: (Reporte | null)[] = [];
  for (const r of malas) reportes.push(await reportar(user, { clave: r.id, nombre: r.nombre }, chatId));

  const registro = await conTope(registroReciente(user), TOPE_MS).catch(() => null);
  const desde = await periodo().catch(() => "En los últimos 7 días");
  if (!registro) sinComprobar.push("el registro de fallas");
  const nada = registro?.length === 0;
  const limpio = `${desde} tu consultorio no tiene fallas registradas`;
  const partes: string[] = [];
  if (!malas.length && !sinComprobar.length && nada) {
    if (tipo === "problema") partes.push(`No. ${limpio} y ahora todo funciona.`);
    else partes.push(`${tipo === "funciona" ? "Sí. " : ""}Ahora todo funciona. ${limpio}.`);
    // Si la app no abrió, el registro no pudo anotarlo: no se niega.
    if (tipo === "caida") partes.push("Si la app no abrió en algún momento, eso no queda en el registro: dime a qué hora fue.");
  } else {
    if (malas.length) {
      partes.push(`Ahora mismo no está funcionando bien ${lista(malas.map((r) => r.nombre))}.`);
      partes.push(reportes.every(Boolean) ? "Lo estamos revisando." : `No pude registrar la solicitud; si te afecta, escribe a ${CONTACTO}.`);
    }
    if (sinComprobar.length) partes.push(`${malas.length ? "Tampoco" : "Ahora no"} pude comprobar ${lista(sinComprobar)}.`);
    if (!malas.length && !sinComprobar.length) partes.push("Ahora todo funciona.");
    if (tasaArreglada) partes.push("La tasa BCV estaba atrasada y ya la actualicé.");
    if (nada) partes.push(`${limpio}.`);
  }
  const lineas = [partes.join(" ")];
  if (registro?.length) {
    lineas.push(`${desde} se registró:`, ...registro.slice(0, 3).map(lineaDe));
    if (registro.length > 3) lineas.push(`Y ${registro.length - 3} más.`);
  }
  lineas.push("¿Te ayudo con algo más?");
  return lineas.join("\n");
}

/** Sin sesión: solo lo general. No dice nada del consultorio ni de ningún usuario. */
export async function diagnosticoPublico(): Promise<{ texto: string; estado: Diagnostico["estado"] }> {
  const base = await revisar("base", async () => (await sql("select 1"), "bien"), { alFallar: "mal" });
  const texto = {
    bien: "Revisé la plataforma y está funcionando. ¿En qué te ayudo?",
    mal: `Detecté una falla en la plataforma. Si no puedes entrar, escribe a ${CONTACTO}.`,
    sin_comprobar: "No pude comprobar la plataforma en este momento. ¿En qué te ayudo?",
  };
  const estado = base.estado === "apagado" ? "bien" : base.estado;
  return { texto: texto[estado], estado };
}

/**
 * Para «scripts/estado»: versión, revisiones y fallas agrupadas de esta instalación. Solo lee; sin nombres, usuarios,
 * consultorios ni datos de pacientes.
 */
export async function estadoInstalacion() {
  const revisadas = await Promise.all([
    revisar("base", async () => (await sql("select 1"), "bien"), { alFallar: "mal" }),
    revisar("archivos", async () => ((await sinDisco()) ? "mal" : "bien")),
    revisar("tasa", async () => {
      const consultorios = await sql<{ id: string }>("select id from clinics");
      for (const c of consultorios) if (!(await rateFor({ clinicId: c.id } as User, dateKey()))) return "mal";
      return consultorios.length ? "bien" : "apagado";
    }),
    correo(),
    respaldo(),
  ]);
  const filas = await sql<{ tipo: string; ruta: string; codigo: string; version: string; veces: number; primera: Date; ultima: Date }>(
    `select tipo, ruta, codigo, version, sum(veces)::int as veces, min(primera) as primera, max(ultima) as ultima from fallas
     group by tipo, ruta, codigo, version order by max(ultima) desc, tipo, ruta, codigo limit 200`,
  ).catch(() => null);
  return {
    version: VERSION,
    compilacion: version(),
    generado: new Date().toISOString(),
    revisiones: Object.fromEntries(revisadas.map((r) => [r.id, r.estado])),
    fallas: filas?.map((f) => {
      const c = conocidaDe(f);
      return { ...f, ruta: f.ruta ? rutaDe(f.ruta) : "", ...(c ? { conocida: c.que, corregida: yaCorregida(c, f.version, VERSION) } : {}) };
    }) ?? "sin_comprobar",
  };
}
