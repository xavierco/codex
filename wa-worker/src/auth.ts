import { createHash, timingSafeEqual } from "node:crypto";

/** Compara en tiempo constante: se comparan resúmenes SHA-256 (siempre misma longitud). */
export function tokenEquals(a: string, b: string): boolean {
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

/**
 * Autoriza una petición. Sin token configurado (vacío o muy corto) se rechaza TODO: nunca se atiende sin autenticar.
 * Acepta `Authorization: Bearer <token>`.
 */
export function isAuthorized(header: string | undefined, configured: string | undefined): boolean {
  if (!configured || configured.length < 16) return false;
  if (!header) return false;
  return tokenEquals(header, `Bearer ${configured}`);
}
