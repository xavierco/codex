import path from "node:path";

/** Los clinic_id de Citadent son UUID o ids alfanuméricos cortos. Nada con barras, puntos ni espacios. */
const CLINIC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function isValidClinicId(value: unknown): value is string {
  return typeof value === "string" && CLINIC_ID_RE.test(value);
}

export function assertClinicId(value: unknown): string {
  if (!isValidClinicId(value)) throw new Error("clinic_id inválido");
  return value;
}

/** Carpeta de la sesión de un consultorio: <raíz>/<clinic_id>. Valida el id y comprueba que quede dentro de la raíz. */
export function sessionDir(root: string, clinicId: unknown): string {
  const id = assertClinicId(clinicId);
  const base = path.resolve(root);
  const dir = path.resolve(base, id);
  if (path.dirname(dir) !== base) throw new Error("ruta de sesión fuera de la raíz");
  return dir;
}
