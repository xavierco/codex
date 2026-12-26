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

/** Variable {{1}} de las plantillas de Meta (60 caracteres): se recorta el nombre, nunca el documento. */
export function templateName(to: string, about: string, doc: string, max = 60): string {
  const name = fullName(to);
  if (!about) {
    const suffix = name && doc ? ` (Doc. ${doc})` : "";
    return `${name.slice(0, max - suffix.length).trim()}${suffix}`;
  }
  const tail = doc ? `, ${doc})` : ")";
  const head = name.slice(0, 20).trim() || "representante";
  const patient = fullName(about).slice(0, max - head.length - tail.length - " (paciente: ".length).trim();
  return `${head} (paciente: ${patient}${tail}`;
}
