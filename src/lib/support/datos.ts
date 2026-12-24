/**
 * Lo único de la app que el chat puede decir, en lista cerrada y puesto por el código (nunca por la IA, que podría
 * inventar cifras): la tasa BCV y la versión. El estado de la solicitud lo arma chat.ts. Nada de pacientes, citas,
 * cobros, otros usuarios ni configuración.
 */
import type { User } from "@/lib/core";
import { formatRate } from "@/lib/money";
import { rateFor, siguienteTasa, type Rate } from "@/lib/rates";
import { dateKey, formatDate } from "@/lib/time";
import { version } from "@/lib/version";
import { buscarRespuesta, KB, normalizar } from "./kb";
import { reportaFalla } from "./preguntas";

const corta = (dia: string) => formatDate(dia).slice(0, 5);
const cifra = (t: Rate) => `${formatRate(t.rate)} (fecha valor ${corta(t.rate_date)})`;

/** Para «¿a cuánto está el dólar?». Sin tasa de hoy no sale ninguna cifra. */
export async function textoTasa(user: User): Promise<string> {
  const hoy = dateKey();
  const [vigente, siguiente] = [await rateFor(user, hoy), await siguienteTasa(user, hoy)];
  if (vigente) return `La tasa BCV de hoy es ${cifra(vigente)}.${siguiente ? ` La siguiente publicada es ${cifra(siguiente)}.` : ""}`;
  return `Ahora no tengo la tasa BCV de hoy.${siguiente ? ` Hay una publicada con fecha valor ${corta(siguiente.rate_date)}, que todavía no rige.` : ""}`;
}

export const textoVersion = () => `Estás usando la versión ${version().slice(0, 8)} de Citadent.`;

const ANTES = "Mientras lo revisamos, puedes seguir así: ";
/**
 * Cómo seguir trabajando mientras soporte revisa, según lo que contó. Solo lo que la guía tiene como alternativa
 * segura; si el tema no la tiene, "".
 */
export async function alternativa(user: User, dicho: string): Promise<string> {
  const tema = /\b(tasa|bcv|dolar)\b/.test(normalizar(dicho)) ? "tasa" : buscarRespuesta(dicho).ids[0];
  if (tema === "tasa") {
    const vigente = await rateFor(user, dateKey());
    return `${ANTES}${vigente ? `la tasa BCV de hoy es ${cifra(vigente)}. Escríbela` : "ahora no tengo la tasa BCV de hoy, así que tómala de la página del BCV y escríbela"} en el campo «Tasa BCV» del cobro.`;
  }
  const como = KB.find((e) => e.id === tema)?.alternativa;
  return como ? `${ANTES}${como}` : "";
}

/** ¿Pregunta la tasa? Contar que no carga es una falla, no esta pregunta. */
export function preguntaTasa(texto: string, antes: string): boolean {
  const q = normalizar(texto);
  if (reportaFalla(texto)) return false;
  if (/\b(cual es|a cuanto (esta|quedo)|cuanto (esta|es)|dime|dame|me das|necesito saber)\b.{0,30}\b(tasa|bcv|dolar)\b|\b(tasa|dolar|bcv) de (hoy|manana)\b|\bvalor (del? )?(bcv|dolar)\b/.test(q)) return true;
  // «No sé cuál es el valor», hablando ya de la tasa.
  return /\bcual es (el |la )?(valor|tasa)\b/.test(q) && /\b(tasa|bcv|dolar)\b/.test(normalizar(`${antes} ${texto}`));
}

export const preguntaVersion = (texto: string) => /\b(que|cual) (es )?(la )?version\b|\bversion (de (la )?)?(app|citadent|aplicacion)\b/.test(normalizar(texto));

export const SIN_DATOS_AJENOS = "Desde este chat no puedo ver ni darte datos de pacientes, citas, cobros ni de otros usuarios o consultorios. Míralos en la app, con tu usuario.";

/** Pide un dato de un paciente, de dinero o de otro usuario o consultorio (no «cómo se hace»). */
export function pideDatoAjeno(texto: string): boolean {
  const q = normalizar(texto);
  if (/\b(como|donde|puedo|se puede|soporte|solicitud)\b/.test(q)) return false;
  return (
    /\b(dame|dime|pasame|muestrame|enviame|mandame|quiero (ver|saber)|necesito (ver|saber)|cual es|cuales son|que|cuantos?|cuantas?)\b.{0,40}\b(paciente|pacientes|senor|senora|otro consultorio|otra clinica|otro usuario|otro doctor|otra doctora)\b/.test(q) ||
    /\b(dame|dime|pasame|muestrame|enviame|mandame|cual es)\b.{0,30}\b(telefono|cedula|direccion|deuda|saldo|historia|contrasena|clave) (de|del)\b|\bcuanto (me )?debe\b/.test(q)
  );
}
