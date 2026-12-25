/** Teléfono y correo de la cuenta: las mismas reglas en el navegador y en el servidor. */
import { toWaPhone } from "./whatsapp/phone";

export const PARA_QUE = "Los usamos para recuperar tu acceso y avisarte de tus solicitudes de soporte.";
export const ACEPTO_WHATSAPP = "Acepto recibir avisos de soporte por WhatsApp.";
export const PREFIJOS = [["58", "+58 (VE)"], ["57", "+57 (CO)"]] as const;
export const TELEFONO_MALO = "Escribe un móvil válido de Venezuela o Colombia.";
export const CORREO_MALO = "Escribe un correo válido.";

/** Para precargar el formulario: prefijo y número como se escriben. */
export const partesMovil = (phone: string) => ({ prefijo: phone.slice(1, 3), numero: phone.startsWith("+58") ? `0${phone.slice(3, 6)}-${phone.slice(6)}` : phone.slice(3) });

export const correoValido = (correo: string) => correo.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(correo);

/** Móvil del titular en formato internacional (+58… o +57…), o null. Sin «+», manda el prefijo elegido. */
export function movilTitular(prefijo: string, numero: string): string | null {
  const texto = numero.trim().replace(/[\s().-]/g, "");
  const completo = texto.startsWith("+") ? texto : texto.length === 12 && texto.startsWith(prefijo) ? `+${texto}` : `+${prefijo}${texto.replace(/^0/, "")}`;
  const wa = toWaPhone(completo);
  return wa && `+${wa}`;
}
