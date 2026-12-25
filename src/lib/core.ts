import { createHash, randomUUID } from "node:crypto";
import type { Query } from "./db";

/** odontologo = el dueño que creó el consultorio. admin y asistencial: médicos con acceso. Ver permisos.ts. */
export type Role = "odontologo" | "asistente" | "admin" | "asistencial";
/** doctorId: la cuenta es de un médico de la lista, y lo que firma va a su nombre. */
export type User = { id: string; clinicId: string; fullName: string; role: Role; clinicName: string; ingreso?: Date; doctorId?: string | null };

/** Error cuyo mensaje se puede mostrar al usuario. */
export class UserError extends Error {
  override name = "UserError"; // así el registro de fallas lo distingue de una falla
}

/** Errores de un formulario, cada uno junto a su campo. */
export class CamposError extends UserError {
  constructor(public campos: Record<string, string>) {
    super("Revise los campos marcados.");
  }
}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function audit(query: Query, user: User, action: string, entity: string, entityId: string, detail = "") {
  await query(
    "insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail) values ($1,$2,$3,$4,$5,$6)",
    [user.clinicId, user.id, action, entity, entityId, detail],
  );
}
