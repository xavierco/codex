import { createHash, randomUUID } from "node:crypto";
import type { Query } from "./db";

export type Role = "odontologo" | "asistente";
export type User = { id: string; clinicId: string; fullName: string; role: Role; clinicName: string };

/** Error cuyo mensaje se puede mostrar al usuario. */
export class UserError extends Error {}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function requireDentist(user: User): void {
  if (user.role !== "odontologo") throw new UserError("Solo el odontólogo puede hacer esto.");
}

export async function audit(query: Query, user: User, action: string, entity: string, entityId: string, detail = "") {
  await query(
    "insert into audit_log (clinic_id, user_id, action, entity, entity_id, detail) values ($1,$2,$3,$4,$5,$6)",
    [user.clinicId, user.id, action, entity, entityId, detail],
  );
}
