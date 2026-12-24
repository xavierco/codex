import { audit, type User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { sql } from "./db";

export const MAX_LOGO_BYTES = 400 * 1024;
export const LOGO_MESSAGE = "Sube una imagen PNG, JPG o WebP de hasta 400 KB.";
export type LogoMime = "image/png" | "image/jpeg" | "image/webp";
const LOGO_MIMES: string[] = ["image/png", "image/jpeg", "image/webp"];

/** El tipo se decide por la firma real de los bytes, no por el tipo que declara el navegador. */
export function logoSignature(bytes: Uint8Array): LogoMime | null {
  const starts = (...sig: number[]) => sig.every((v, i) => bytes[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export async function saveLogo(user: User, file: { type: string; bytes: Uint8Array }, showName = true): Promise<void> {
  requireAdmin(user);
  const declared = LOGO_MIMES.includes(file.type) ? (file.type as LogoMime) : null;
  if (!declared || file.bytes.length === 0 || file.bytes.length > MAX_LOGO_BYTES || logoSignature(file.bytes) !== declared) {
    throw new UserError(LOGO_MESSAGE);
  }
  await sql(
    `insert into clinic_logos (clinic_id, mime, data, bytes, show_name, updated_at) values ($1, $2, $3, $4, $5, now())
     on conflict (clinic_id) do update set mime = excluded.mime, data = excluded.data, bytes = excluded.bytes, show_name = excluded.show_name, updated_at = now()`,
    [user.clinicId, declared, file.bytes, file.bytes.length, showName],
  );
  await audit(sql, user, "logo_subido", "clinic_logo", user.clinicId, declared);
}

/** Cambia solo si el nombre del consultorio se muestra junto al logo. */
export async function setLogoShowName(user: User, show: boolean): Promise<void> {
  requireAdmin(user);
  const rows = await sql<{ clinic_id: string }>(
    "update clinic_logos set show_name = $2 where clinic_id = $1 returning clinic_id",
    [user.clinicId, show],
  );
  if (!rows[0]) throw new UserError("Primero sube un logo.");
  await audit(sql, user, "logo_nombre", "clinic_logo", user.clinicId, String(show));
}

export async function removeLogo(user: User): Promise<void> {
  requireAdmin(user);
  await sql("delete from clinic_logos where clinic_id = $1", [user.clinicId]);
  await audit(sql, user, "logo_quitado", "clinic_logo", user.clinicId);
}

export async function getLogo(clinicId: string): Promise<{ mime: LogoMime; content: Uint8Array; version: number } | null> {
  const rows = await sql<{ mime: LogoMime; data: Uint8Array; updated_at: Date }>(
    "select mime, data, updated_at from clinic_logos where clinic_id = $1",
    [clinicId],
  );
  const row = rows[0];
  if (!row) return null;
  return { mime: row.mime, content: row.data, version: Math.floor(new Date(row.updated_at).getTime() / 1000) };
}

/** Sin traer los bytes: para que el layout sepa si pintar el logo y con qué versión. */
export async function hasLogo(clinicId: string): Promise<{ has: boolean; version: number; showName: boolean }> {
  const rows = await sql<{ updated_at: Date; show_name: boolean }>(
    "select updated_at, show_name from clinic_logos where clinic_id = $1",
    [clinicId],
  );
  const row = rows[0];
  if (!row) return { has: false, version: 0, showName: true };
  return { has: true, version: Math.floor(new Date(row.updated_at).getTime() / 1000), showName: row.show_name };
}
