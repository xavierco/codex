/**
 * Pista para quien olvidó qué correo registró. Al ingresar, el equipo queda con una cookie firmada que
 * solo lleva el identificador de la cuenta (nunca el correo). Con ella, y solo con ella, se muestra el
 * correo enmascarado: jamás a partir de un usuario o correo que escriba el visitante.
 */
import { timingSafeEqual } from "node:crypto";
import { sql } from "./db";
import { firmar, secreto } from "./support/public";

export const COOKIE_EQUIPO = "citadent_equipo";
export const DIAS_EQUIPO = 90;

/** «in***o@gmail.com»; con 4 letras o menos antes de la @, solo la primera. */
export function pistaCorreo(correo: string): string {
  const arroba = correo.lastIndexOf("@");
  const local = correo.slice(0, arroba);
  const visible = local.length <= 4 ? `${local.slice(0, 1)}***` : `${local.slice(0, 2)}***${local.slice(-1)}`;
  return `${visible}${correo.slice(arroba)}`;
}

export async function marcaDeEquipo(userId: string): Promise<string> {
  return `${userId}.${firmar(await secreto(), `equipo:${userId}`)}`;
}

/** null: equipo desconocido, firma inválida o cuenta desactivada. pista null: cuenta sin correo confirmado. */
export async function pistaDeEquipo(cookie: string | undefined): Promise<{ pista: string | null } | null> {
  const [id, firma, resto] = (cookie ?? "").split(".");
  if (!id || !firma || resto !== undefined) return null;
  const buena = Buffer.from(firmar(await secreto(), `equipo:${id}`));
  const dada = Buffer.from(firma);
  if (dada.length !== buena.length || !timingSafeEqual(dada, buena)) return null;
  const [cuenta] = await sql<{ email: string | null }>("select email from users where id=$1 and active", [id]);
  return cuenta ? { pista: cuenta.email ? pistaCorreo(cuenta.email) : null } : null;
}

export function textoPista({ pista }: { pista: string | null }): string {
  return pista
    ? `En este equipo la cuenta usada tiene registrado ${pista}. Si estás usando otro correo, ese es el motivo.`
    : "En este equipo la cuenta usada no tiene correo confirmado. Usa el código de recuperación (odontólogo) o pide al odontólogo o a un Admin una contraseña temporal.";
}
