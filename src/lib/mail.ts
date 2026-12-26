/**
 * Envío de correo por la API HTTP de Resend (sin dependencias). HTML con su versión en texto (correo-plantilla.ts),
 * logo incrustado y sin seguimiento.
 * En los registros solo quedan códigos de estado: nunca direcciones, códigos ni la clave.
 */
import { appendFile } from "node:fs/promises";
import { anotarFalla, codigoDe } from "./fallas";
import { LOGO_PNG } from "./correo-logo";

export const CONTACTO = "contacto.citadent@gmail.com"; // el mismo correo publicado en Privacidad y Condiciones
export const REMITENTE_CORREO = "no-reply@citadent.tech";
const REMITENTE = `Citadent <${REMITENTE_CORREO}>`;
export const MINUTOS = 15; // vida de un código
export const MAX_POR_CORREO = 5; // pedidos por correo en 24 horas

/**
 * Modo de prueba: en vez de enviar, agrega el mensaje a un archivo. Solo vale en las pruebas o en la demo
 * en memoria; con DATABASE_URL (producción) se ignora aunque la variable esté puesta.
 */
function buzonDePrueba(): string | null {
  const esPrueba = !process.env.DATABASE_URL && (process.env.DEMO_MODE === "1" || process.env.NODE_ENV === "test");
  return (esPrueba && process.env.RESET_EMAIL_OUTBOX) || null;
}

/** Sin la bandera o sin clave, la recuperación por correo no se ofrece en ninguna pantalla. */
export const correoActivo = () => process.env.RESET_EMAIL_ENABLED === "true" && Boolean(process.env.RESEND_API_KEY || buzonDePrueba());

export async function enviarCorreo({ para, asunto, texto, html, idempotencia, intentos = 2 }: { para: string; asunto: string; texto: string; html: string; idempotencia: string; intentos?: number }): Promise<boolean> {
  const mensaje = {
    from: REMITENTE, to: [para], reply_to: CONTACTO, subject: asunto, text: texto, html,
    headers: { "Content-Language": "es" },
    attachments: [{ filename: "citadent.png", content: LOGO_PNG, content_id: "citadent-logo" }],
  };
  const buzon = buzonDePrueba();
  if (buzon) {
    await appendFile(buzon, `${JSON.stringify({ ...mensaje, idempotencia })}\n`, { mode: 0o600 });
    return true;
  }
  // Un reintento ante falla de red o del servidor; la misma clave de idempotencia evita el envío doble.
  for (let intento = 0; intento < intentos; intento++) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "User-Agent": "citadent/1.0",
          "Idempotency-Key": idempotencia,
        },
        body: JSON.stringify(mensaje),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return true;
      console.error("correo: Resend respondió HTTP", res.status);
      void anotarFalla({ tipo: "correo", codigo: `HTTP_${res.status}` });
      if (res.status < 500) return false;
    } catch (err) {
      console.error("correo: sin respuesta de Resend:", err instanceof Error ? err.name : "desconocido");
      void anotarFalla({ tipo: "correo", codigo: codigoDe(err) });
    }
  }
  return false;
}
