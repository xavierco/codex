/** Cédula o pasaporte enmascarado: «V-****5678». Vacío si no hay documento. Nunca devuelve el número completo. */
export function maskDocument(number: string | null | undefined, type?: string | null): string {
  const raw = (number ?? "").replace(/[\s.]/g, "").toUpperCase();
  if (!raw) return "";
  const own = /^([VEP])-?(?=\d)/.exec(raw);
  const prefix = own?.[1] ?? (type ?? "").trim().toUpperCase();
  const body = raw.slice(own?.[0].length ?? 0).replace(/[^A-Z0-9]/g, "");
  if (!body) return "";
  const masked = body.length > 4 ? `****${body.slice(-4)}` : body.length > 2 ? `${"*".repeat(body.length - 2)}${body.slice(-2)}` : "****";
  return prefix ? `${prefix}-${masked}` : masked;
}

/** Nombre y apellido tal como están registrados, sin espacios de más. */
export const fullName = (name: string | null | undefined): string => (name ?? "").replace(/\s+/g, " ").trim();
