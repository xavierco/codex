/** Alta de una persona: los mismos datos obligatorios en «Usuarios» y al configurar el consultorio. */
import { leerCuentaNueva, revisar } from "./accounts";
import { agregarAsistente } from "./asistentes";
import type { User } from "./core";
import { sql } from "./db";
import { addDoctor, SPECIALTIES } from "./doctors";
import { requireAdmin } from "./permisos";
import { conTrato, SIN_TRATO, TRATOS } from "./trato";

export type Persona = {
  title?: string; name: string; specialty?: string; other?: string; access?: string; confirma?: boolean;
  username?: string; email?: string; phone?: string; prefijo?: string;
};

/** Revisa todo de una vez, para marcar cada campo que esté mal. */
export async function validarPersona(input: Persona, medico: boolean, campos: Record<string, string> = {}) {
  if (![...TRATOS, SIN_TRATO].includes(input.title ?? "")) campos.title = "Elija el trato.";
  if (conTrato(input.title ?? "", input.name).length < 3) campos.name = "Escriba el nombre y apellido.";
  if (medico) {
    if (!SPECIALTIES.includes(input.specialty ?? "")) campos.specialty = "Elija la especialidad.";
    else if (input.specialty === "Otra" && !input.other?.trim()) campos.other = "Escriba la especialidad.";
  }
  const cuenta = await leerCuentaNueva(sql, input, campos);
  revisar(campos);
  return cuenta;
}

/** Médico (Admin o Asistencial, según `access`) o asistente, con su cuenta y su invitación. */
export async function altaPersona(user: User, input: Persona, asistente = false): Promise<{ invitado: boolean; aviso: string }> {
  requireAdmin(user);
  const cuenta = await validarPersona(input, !asistente);
  const datos = { ...input, ...cuenta, prefijo: "" };
  if (!asistente) return addDoctor(user, { ...datos, specialty: input.specialty ?? "" });
  return agregarAsistente(user, datos);
}
