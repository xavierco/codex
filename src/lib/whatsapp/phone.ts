/**
 * Normaliza un teléfono móvil de Venezuela o Colombia al formato de la API de WhatsApp Cloud (sin +).
 * Venezuela: 58 + 10 dígitos. Acepta 0414-1234567, 414 1234567, +58 414 1234567 y 584141234567.
 * Colombia: 57 + 10 dígitos. Acepta +57 300 1234567, 57 3001234567, 573001234567 y 3001234567 (10 dígitos que empiezan por 3).
 * Devuelve null si no es válido. Solo móviles: los fijos (VE 02xx, CO 1/6/7 etc.) no tienen WhatsApp, igual que en messages.ts.
 */
export function toWaPhone(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let text = raw.trim().replace(/[\s().-]/g, "");
  const hasPlus = text.startsWith("+");
  if (hasPlus) text = text.slice(1);
  if (!/^\d+$/.test(text)) return null;

  if (text.length === 12 && text.startsWith("57")) return /^3\d{9}$/.test(text.slice(2)) ? text : null;
  if (!hasPlus && text.length === 10 && text.startsWith("3")) return /^3\d{9}$/.test(text) ? `57${text}` : null;

  let national: string;
  if (text.length === 12 && text.startsWith("58")) national = text.slice(2);
  else if (!hasPlus && text.length === 11 && text.startsWith("0")) national = text.slice(1);
  else if (!hasPlus && text.length === 10) national = text;
  else return null;

  if (!/^4\d{9}$/.test(national)) return null;
  return `58${national}`;
}
