/** Guía pública (sin sesión): solo problemas de ingreso. Cada respuesta describe lo que la app hace hoy. */
import { CONTACTO, MAX_POR_CORREO, MINUTOS, REMITENTE_CORREO } from "@/lib/mail";
import type { Entrada } from "./kb";

/** La guía cambia según esté o no encendida la recuperación por correo. */
export function kbIngreso(porCorreo: boolean): Entrada[] {
  const enlace = porCorreo ? "«Olvidé mi usuario o contraseña»" : "«Olvidé mi contraseña»";
  const porElCorreo = `Pulsa ${enlace}, escribe tu correo y te llegará tu usuario y un código (sirve una vez y vence en 15 minutos); con él pones una contraseña nueva. Solo funciona si antes confirmaste ese correo en Ajustes → Mi cuenta.`;
  return [
    {
      id: "contrasena",
      titulo: "Contraseña olvidada y cómo recuperar el acceso",
      palabras: ["contrasena", "clave", "password", "olvide", "olvido", "recuperar", "recuperacion del acceso", "no puedo entrar", "no puedo ingresar", "no me deja entrar", "no me deja ingresar", "incorrecta", "incorrectos"],
      respuesta: porCorreo
        ? `${porElCorreo}\nSin correo confirmado: el odontólogo usa su código de recuperación y la asistente pide al odontólogo una contraseña nueva. Si nada sirve, escribe a ${CONTACTO}.`
        : `Si eres el odontólogo: pulsa ${enlace} y escribe tu usuario, tu código de recuperación y una contraseña nueva de 8 caracteres o más.\nSi eres asistente: pide al odontólogo que te ponga una nueva en Ajustes → Usuarios.\nSin código de recuperación, escribe a ${CONTACTO}. Hoy no se envían correos para restablecerla.`,
    },
    {
      id: "usuario",
      titulo: "Usuario olvidado",
      palabras: ["usuario", "nombre de usuario", "user"],
      respuesta: porCorreo
        ? `${porElCorreo}\nSin correo confirmado: la asistente pregunta su usuario al odontólogo (Ajustes → Usuarios). Si eres el odontólogo, escribe a ${CONTACTO}.`
        : `Si eres asistente: el odontólogo ve tu usuario en Ajustes → Usuarios.\nSi eres el odontólogo y no lo recuerdas, escribe a ${CONTACTO}. El usuario va sin espacios y no distingue mayúsculas.`,
    },
    {
      id: "codigo",
      titulo: porCorreo ? "No llega el correo con el código, o el código no sirve" : "El código de recuperación no llega o no sirve",
      palabras: ["codigo", "codigos", "sms", "no llega", "no me llega", ...(porCorreo ? ["no recibo", "no me ha llegado", "no ha llegado", "spam", "no deseado"] : [])],
      respuesta: porCorreo
        ? [
            "Revisa en este orden:",
            "1) Solo llega si antes registraste y confirmaste ese correo en Ajustes → Mi cuenta (es lo más común), así que escribe ese mismo correo, sin errores.",
            `2) Mira en no deseado, busca ${REMITENTE_CORREO} y usa solo el último código (vence en ${MINUTOS} minutos; máximo de ${MAX_POR_CORREO} pedidos al día).`,
            "3) Si no lo registraste no llegará: como odontólogo usa tu código de recuperación, y como asistente pide al odontólogo una contraseña nueva.",
            `Ayuda: ${CONTACTO}.`,
          ].join("\n")
        : `Citadent no envía códigos por correo, SMS ni WhatsApp. El código de recuperación lo genera el odontólogo en Ajustes → Mi cuenta y lo anota.\nSirve una sola vez y solo vale el último generado. Cópialo completo (no usa 0, O, 1, I ni L).\nSi no lo tienes, escribe a ${CONTACTO}.`,
    },
    {
      id: "bloqueada",
      titulo: "Cuenta bloqueada",
      palabras: ["bloqueada", "bloqueado", "bloqueo", "demasiados intentos", "muchos intentos", "desactivada", "desactivado"],
      respuesta: "Tras 5 intentos fallidos seguidos se bloquea el ingreso durante 15 minutos. Espera ese tiempo y vuelve a intentar con calma.\nSi eres asistente, el odontólogo puede ponerte una contraseña nueva en Ajustes → Usuarios o confirmar que tu cuenta siga activa.",
    },
    {
      id: "recordar",
      titulo: "Recordar este equipo",
      palabras: ["recordar este equipo", "recordar equipo", "recordar", "sesion", "me saca", "me cierra"],
      respuesta: "Al ingresar puedes marcar «Recordar este equipo por 30 días»; sin marcarlo la sesión dura 7 días. Úsalo solo en tu equipo personal.\nSi igual te pide la contraseña, revisa que el navegador no borre las cookies al cerrarse ni estés en modo privado.",
    },
    {
      id: "navegador",
      titulo: "Problemas del navegador",
      palabras: ["navegador", "cookies", "chrome", "safari", "firefox", "pantalla en blanco", "no carga", "no abre", "huella", "face id"],
      respuesta: "Actualiza el navegador (Chrome o Safari), recarga la página, permite las cookies y prueba sin modo privado.\nSi usas huella o Face ID y falla, entra con usuario y contraseña.",
    },
  ];
}
