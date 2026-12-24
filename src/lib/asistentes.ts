/** Alta y cambios de asistentes, para el dueño o un Admin (los médicos están en doctors.ts). */
import { corregirContacto, crearInvitado, usuarioValido } from "./accounts";
import { audit, User, UserError } from "./core";
import { transaction } from "./db";
import { enviarInvitacion, normalizarCorreo } from "./email-reset";
import { anotarNombre } from "./nombres";
import { requireAdmin } from "./permisos";
import { conTrato } from "./trato";

export type Alta = { title?: string; name: string; username: string; email: string; phone?: string | null };

function nombreDe(title: string | undefined, name: string) {
  const completo = conTrato(title ?? "", name).slice(0, 120);
  if (completo.length < 3) throw new UserError("Escriba el nombre y apellido.");
  return completo;
}

/** La misma invitación con clave temporal que los médicos. Los datos obligatorios se revisan en alta.ts. */
export async function agregarAsistente(user: User, input: Alta): Promise<{ invitado: boolean; aviso: string }> {
  requireAdmin(user);
  const cuenta = {
    name: nombreDe(input.title, input.name), username: usuarioValido(input.username), role: "asistente" as const,
    email: normalizarCorreo(input.email), phone: input.phone,
  };
  const userId = await transaction((query) => crearInvitado(query, user, cuenta));
  const aviso = await enviarInvitacion(user, userId);
  return { invitado: !aviso, aviso };
}

/** Vuelve a mandar la clave temporal, corrigiendo correo y teléfono si hace falta. Solo antes de su primer ingreso. */
export async function reenviarAsistente(user: User, id: string, input: { email: string; phone?: string; prefijo?: string }): Promise<string> {
  requireAdmin(user);
  await transaction(async (query) => {
    const [u] = await query(
      "select 1 from users where id=$1 and clinic_id=$2 and role='asistente' and active and invite_expires_at is not null and not ya_entro for update",
      [id, user.clinicId],
    );
    if (!u) throw new UserError("Esa cuenta no está esperando una invitación.");
    await corregirContacto(query, user, id, input);
  });
  return enviarInvitacion(user, id);
}

export function editarAsistente(user: User, id: string, title: string, escrito: string) {
  requireAdmin(user);
  const name = nombreDe(title, escrito);
  return transaction(async (query) => {
    const [u] = await query<{ full_name: string }>("select full_name from users where id=$1 and clinic_id=$2 and role='asistente' for update", [id, user.clinicId]);
    if (!u) throw new UserError("Usuario no encontrado.");
    if (name === u.full_name) return;
    await anotarNombre(query, user.clinicId, id, u.full_name, "");
    await query("update users set full_name=$2 where id=$1", [id, name]);
    await audit(query, user, "nombre_cambiado", "user", id, `${u.full_name} → ${name}`);
  });
}
