/** Textos fijos que comparten los dos chats. Sin dependencias. */
export const COPIAS = "De las copias de seguridad se encarga Citadent en el servidor; no tienes que configurar nada.";
export const PRECIOS = "Citadent está en etapa piloto y los precios aún no están definidos. Si te interesa, escríbenos a contacto.citadent@gmail.com y te avisamos.";
export const SOY_IA = "Soy una IA, la asistente de Citadent. Si no lo resuelvo, lo paso a soporte avanzado.";
export const SOY_IA_PUBLICO = "Soy una IA, la asistente de Citadent. Si necesitas soporte avanzado, escribe a contacto.citadent@gmail.com.";
export const SIN_REGISTRO = "Desde aquí no puedo registrar solicitudes ni avisar a nadie. Si necesitas soporte avanzado, escribe a contacto.citadent@gmail.com.";
export const SIN_IMAGENES = "Por ahora no puedo recibir imágenes. Cuéntame qué dice el mensaje o qué ves en la pantalla.";
export const PEDIR_DETALLE = "Claro. Cuéntame en una frase qué pasa y en qué pantalla, y si no lo resuelvo lo paso a soporte avanzado.";
/** Sin IA, cada respuesta de la guía ofrece escalar: basta con contestar que sí. */
export const OFRECER = "¿Lo paso a soporte avanzado? Responde «sí» y registro la solicitud.";
export const ANTES_DE_PASARLO = "Antes de pasarlo a soporte avanzado (si prefieres no contestar, dime «envíalo»): ";
export const REPREGUNTA = "Gracias. Para avanzar me falta que me respondas esto:";
export const PREGUNTA_RESUELTO = "¿Te funcionó?";
export const POR_PROBAR = "Gracias por probarlo.";
export const ANOTADO_PROBADO = "Gracias por probarlo. Ya lo anoté en tu solicitud; te aviso por aquí.";
/** La solución «no se reproduce»: soporte dice qué comprobó. */
export const noSeReproduce = (que: string) => `Lo revisamos desde soporte avanzado y ${que} está funcionando bien. Puede ser algo guardado en tu navegador.\n1. Cierra sesión y vuelve a entrar.\n2. Si sigue igual, abre Citadent en otro navegador.\n${PREGUNTA_RESUELTO}`;
export const REABIERTA = "La reabrí. Cuéntame qué pasa ahora y lo añado.";
// Cierre por el cliente. Con nombre = lo que se muestra; sin él = lo que queda en el historial (y puede ver la IA).
const con = (nombre: string) => (nombre ? `, ${nombre}` : "");
export const cierroSolicitud = (nombre: string, n: string) => `¡Qué bueno que ya quedó${con(nombre)}! ¿Cierro tu solicitud n.º ${n}?`;
export const cierroSeguro = (n: string) => `Para no equivocarme: ¿Cierro tu solicitud n.º ${n}?`;
export const quedoAlgoMas = (nombre: string) => `¡Qué bueno que ya quedó${con(nombre)}! ¿Te ayudo con algo más?`;
export const conGustoAlgoMas = (nombre: string) => `¡Con gusto${con(nombre)}! ¿Te ayudo con algo más?`;
const DESPEDIDA = "Aquí estamos cuando nos necesites.";
const BUEN: Record<string, string> = { "Buenos días": "un buen día", "Buenas tardes": "una buena tarde", "Buenas noches": "una buena noche" };
/** `saludo` es el de la hora («Buenas tardes»). */
export const despedida = (nombre: string, saludo: string, cerrada: boolean) =>
  `Listo${cerrada ? ", quedó cerrada" : ""}. Gracias por escribirnos${con(nombre)}. ¡Que tengas ${BUEN[saludo]}! ${DESPEDIDA}`;
export const esDespedida = (texto: string) => texto.endsWith(DESPEDIDA);
export const esCierre = (texto: string) => texto.startsWith("Listo, quedó cerrada.");
export const CON_GUSTO = `¡Con gusto! ${DESPEDIDA}`;
export const QUE_FALTA = "Entendido, la dejo abierta. ¿Qué falta por resolver?";
export const CUENTAME = "Claro, cuéntame.";
export const SEGUIMOS_CUENTA = "Claro. Cuéntame qué más quieres añadir a tu solicitud.";
export const OLVIDADO = "Me alegra. Si vuelve a pasar, cuéntamelo aquí.";
export const DUDA_CASO = "¿Es sobre tu solicitud abierta o es otra cosa?";
// Contestación a lo que preguntó soporte: la IA solo dice de qué tipo es; la frase la pone el código.
export const CONTESTO = "Gracias, con eso me ayudas. Lo reviso y te aviso.";
export const NO_SABE = "No te preocupes, con eso me basta. Lo reviso y te aviso.";
export const SE_CULPA = "No te preocupes, no es culpa tuya. Lo reviso y te aviso.";
export const CIERRO_O_SIGO = "¡Con gusto! ¿Cierro la solicitud o prefieres que lo siga revisando?";
export const SIGO = "Entendido, lo sigo revisando y te aviso.";
export const AGREGADO = "Gracias, lo agrego. Lo sigo revisando.";
export const SIGUE_ABIERTA = "La dejo abierta. Si quieres que la cierre, escribe «ciérrala».";
export const TOMADA = "No te preocupes, nuestro equipo de soporte avanzado ya está trabajando en tu problema.";
/** El canal es el que de verdad se usará. */
export const tomada = (canal: string | null, ofrecerCorreo: boolean) =>
  `${TOMADA} No hace falta que esperes en el chat: apenas tenga la información te aviso ${canal ? `por ${canal}` : "aquí mismo, en el botón de Soporte"}.` +
  (!canal && ofrecerCorreo ? " Si quieres que te avise por correo, regístralo en «Ajustes» → «Mi cuenta»." : "");
/** Despedida de los cierres naturales: cuatro formas para que no suene a grabación. */
export const despedidaVariada = (nombre: string, saludo: string, n: number) =>
  [
    despedida(nombre, saludo, false),
    `¡Con gusto${con(nombre)}! Que tengas ${BUEN[saludo]}. ${DESPEDIDA}`,
    `Perfecto${con(nombre)}. ¡Que tengas ${BUEN[saludo]}! ${DESPEDIDA}`,
    `Gracias a ti${con(nombre)}. Que tengas ${BUEN[saludo]}. ${DESPEDIDA}`,
  ][n % 4];
