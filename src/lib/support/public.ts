/**
 * Ayuda pública de ingreso (sin sesión). No lee usuarios, consultorios ni pacientes, no guarda lo que se
 * escribe y no crea tickets. En la base solo quedan contadores: identificador de cookie y hash de la IP.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { UserError } from "@/lib/core";
import { sql, transaction } from "@/lib/db";
import { correoActivo, CONTACTO, REMITENTE_CORREO } from "@/lib/mail";
import { iaActiva, preguntarIngreso } from "./ai";
import { buscarRespuesta, normalizar } from "./kb";
import { diagnosticoPublico } from "./diagnostico";
import { saludoHora } from "./forma";
import { kbIngreso } from "./kb-ingreso";
import { COMERCIAL } from "./kb-comercial";
import { afirmaHecho, ofreceImagen, preguntaCodigoNoSirve, preguntaCualCorreo, preguntaNoLlega, preguntaOtroCodigo, preguntaPrecio, preguntaRegistrado, preguntaRespaldo, preguntaSiEsPersona, esCierreNatural, preguntaEstado, sinAfirmarEstado } from "./preguntas";
import { redact } from "./redact";
import { COPIAS, despedida, PRECIOS, SIN_IMAGENES, SIN_REGISTRO, SOY_IA_PUBLICO } from "./textos";

export const MAX_CONSULTAS = 3;
export const MAX_PREGUNTA = 500;
export const COOKIE_AYUDA = "citadent_ayuda";

export const FUERA_DE_TEMA = `Aquí te ayudo a ingresar y con preguntas sobre Citadent: qué es, funciones, cómo empezar y privacidad. Para lo demás, escribe a ${CONTACTO}.`;
export const LIMITE_VISITANTE = `Ya usaste tus ${MAX_CONSULTAS} consultas de hoy. Puedes seguir con la recuperación de acceso o escribir a ${CONTACTO}.`;

export const NO_PUEDO_DECIR = "Por seguridad, aquí no puedo decir si un correo está registrado.";
/** Las dos direcciones propias: lo único que no se tapa en la respuesta de la IA. */
const PUBLICAS = new RegExp(`(${[CONTACTO, REMITENTE_CORREO].map((c) => c.replaceAll(".", "\\.")).join("|")})`);

/** Tapa datos en lo que escribe la IA, salvo las direcciones propias. */
export const taparSalida = (texto: string) => texto.split(PUBLICAS).map((parte, i) => (i % 2 ? parte : redact(parte))).join("");
/** Importes: aquí no se da ninguno. */
const CIFRAS = /(\$|€|\bUSD|\bBs\.?)\s?\d|\d\s?(\$|€|USD\b|d[oó]lares|bol[ií]vares)/i;

export const publicoActivo = () => process.env.SUPPORT_PUBLIC_ENABLED === "true";

export type Consulta = { respuesta: string; agotado: boolean; restantes: number; cookie: string };

/** Secreto de esta instalación, para firmar y para las huellas. */
export async function secreto(): Promise<string> {
  await sql("insert into public_help_secret (id, secret) values (1, $1) on conflict do nothing", [randomBytes(32).toString("base64url")]);
  return (await sql<{ secret: string }>("select secret from public_help_secret where id=1"))[0].secret;
}

export const firmar = (clave: string, valor: string) => createHmac("sha256", clave).update(valor).digest("base64url");

/** El identificador de una cookie con firma válida; si no, uno nuevo. */
function visitante(clave: string, cookie: string | null): string {
  const [id, firma, resto] = (cookie ?? "").split(".");
  if (id && firma && resto === undefined) {
    const a = Buffer.from(firma);
    const b = Buffer.from(firmar(clave, `cookie:${id}`));
    if (a.length === b.length && timingSafeEqual(a, b)) return id;
  }
  return randomUUID();
}

/**
 * Aparta una consulta de forma atómica. Cuenta por cookie y por IP (vale el mayor) en 24 horas. Con el tope
 * global de IA agotado la consulta vale igual, pero responde la guía local.
 */
function reservar(id: string, ipHash: string, quiereIA: boolean) {
  const limiteIA = Number(process.env.SUPPORT_PUBLIC_AI_DAILY_LIMIT || 30);
  return transaction(async (query) => {
    await query("select pg_advisory_xact_lock(13)");
    await query("delete from public_help_uses where at < now() - interval '24 hours'");
    const [n] = await query<{ cookie: number; ip: number; ia: number }>(
      `select count(*) filter (where visitor=$1)::int as cookie, count(*) filter (where ip_hash=$2)::int as ip,
         count(*) filter (where ai)::int as ia from public_help_uses`,
      [id, ipHash],
    );
    const usadas = Math.max(n.cookie, n.ip);
    if (usadas >= MAX_CONSULTAS) return null;
    const usaIA = quiereIA && n.ia < limiteIA;
    await query("insert into public_help_uses (visitor, ip_hash, ai) values ($1,$2,$3)", [id, ipHash, usaIA]);
    return { restantes: MAX_CONSULTAS - usadas - 1, usaIA };
  });
}

export async function consultar(texto: string, cookie: string | null, ip: string): Promise<Consulta> {
  const pregunta = texto.trim();
  if (pregunta.length < 1 || pregunta.length > MAX_PREGUNTA) throw new UserError(`Escribe una pregunta de 1 a ${MAX_PREGUNTA} caracteres.`);
  const clave = await secreto();
  const id = visitante(clave, cookie);
  const nueva = `${id}.${firmar(clave, `cookie:${id}`)}`;
  const porCorreo = correoActivo();
  // Lo que tiene respuesta fija no gasta IA. Lo del código es un procedimiento: la IA llegó a mezclar sus pasos.
  const estadoGeneral = async () => (await diagnosticoPublico()).texto;
  const directa = ofreceImagen(pregunta) ? SIN_IMAGENES : preguntaSiEsPersona(pregunta) ? SOY_IA_PUBLICO : preguntaPrecio(pregunta) ? PRECIOS : preguntaRespaldo(pregunta) ? COPIAS
    : preguntaEstado(pregunta) ? await estadoGeneral() // sin sesión, solo lo general y sin historial
    // Sin conversación guardada no se sabe qué se preguntó: solo las despedidas que no dejan duda.
    : esCierreNatural(pregunta) && /gracias|todo|nada mas|chao|adios|hasta/.test(normalizar(pregunta)) ? despedida("", saludoHora(new Date()), false)
    : null;
  const fija = !porCorreo ? null
    : preguntaCualCorreo(pregunta) ? "que-correo"
    : preguntaCodigoNoSirve(pregunta) ? "codigo-no-sirve"
    : preguntaNoLlega(pregunta) || preguntaRegistrado(pregunta) ? "codigo"
    : preguntaOtroCodigo(pregunta) ? "otro-codigo"
    : null;
  const cupo = await reservar(id, firmar(clave, `ip:${ip}`), iaActiva() && !directa && !fija);
  if (!cupo) return { respuesta: LIMITE_VISITANTE, agotado: true, restantes: 0, cookie: nueva };

  const guia = [...kbIngreso(porCorreo), ...COMERCIAL];
  const ia = cupo.usaIA ? await preguntarIngreso(pregunta, guia) : null;
  let respuesta: string;
  if (directa) {
    respuesta = directa;
  } else if (ia !== null) {
    // Aquí no se registra nada: si el texto lo da por hecho, se sustituye.
    respuesta = !ia.enTema ? FUERA_DE_TEMA : CIFRAS.test(ia.respuesta) ? PRECIOS : afirmaHecho(ia.respuesta) ? SIN_REGISTRO : taparSalida(sinAfirmarEstado(ia.respuesta) || (await estadoGeneral()));
  } else if (fija) {
    const pasos = guia.find((e) => e.id === fija)!.respuesta;
    respuesta = preguntaRegistrado(pregunta) ? `${NO_PUEDO_DECIR}\n${pasos}` : pasos;
  } else {
    const local = buscarRespuesta(pregunta, guia);
    respuesta = local.confianza === "alta" ? local.respuesta : FUERA_DE_TEMA;
  }
  return { respuesta, agotado: cupo.restantes === 0, restantes: cupo.restantes, cookie: nueva };
}
