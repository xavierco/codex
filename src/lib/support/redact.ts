/** Quita datos personales de un texto antes de guardarlo o enviarlo: documentos, teléfonos, correos y números largos. */
const MARCA = "[dato oculto]";
export const MAX_TEXTO = 1000;

const PATRONES: RegExp[] = [
  // Correos.
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  // Teléfonos internacionales (+58 / +57 y otros prefijos), con espacios o guiones.
  /\+\d{1,3}[\s-]?(?:\d[\s-]?){9,12}\d/g,
  // Teléfonos locales 04xx / 03xx / 02xx, con espacios o guiones.
  /\b0(?:4\d{2}|3\d{2}|2\d{2})[\s-]?\d{3}[\s-]?\d{4}\b/g,
  // Documentos con letra: V-12345678, E-12.345.678, J-123456789.
  /\b[VEJGPvejgp]-?\d{1,3}(?:\.?\d{3}){2,3}\b/g,
  // Números con puntos (cédulas escritas como 12.345.678).
  /\b\d{1,3}(?:\.\d{3}){2,3}\b/g,
  // Cualquier secuencia larga de dígitos (7 o más).
  /\b\d{7,}\b/g,
];

/** Sustituye datos personales por «[dato oculto]» y recorta el resultado a 1000 caracteres. */
export function redact(text: string): string {
  let out = String(text ?? "");
  for (const patron of PATRONES) out = out.replace(patron, MARCA);
  return out.slice(0, MAX_TEXTO);
}
