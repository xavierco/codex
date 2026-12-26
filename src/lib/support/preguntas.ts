/** Reconoce las preguntas sobre el correo con el código. Sin dependencias: lo usan los dos chats. */
import { normalizar } from "./kb";

const DE_PACIENTES = /\b(paciente|pacientes|recordatorio|recordatorios|whatsapp|wasap|cita|citas)\b/;

/** «¿Por qué no me llega el código?», «no llega el correo», «no recibo nada». */
export function preguntaNoLlega(texto: string): boolean {
  const q = normalizar(texto);
  if (DE_PACIENTES.test(q)) return false;
  const falla = /\bno (me )?(ha |he |esta )?(llega|llego|llegado|llegando|recibo|recibi|recibido|aparece|aparecio)\b|\b(nunca|tampoco) (me )?(llego|llega|recibi|recibo)\b/.test(q);
  return falla && /\b(codigo|codigos|correo|mail|email|mensaje|nada)\b/.test(q);
}

/** «¿Está registrado mi correo?» */
export function preguntaRegistrado(texto: string): boolean {
  const q = normalizar(texto);
  return !DE_PACIENTES.test(q) && /\b(correo|mail|email)\b.*\b(registrado|asociado|inscrito|confirmado)\b|\b(registrado|registrada)\b.*\b(correo|mail|email)\b/.test(q);
}

/** «No recuerdo con qué correo me registré». */
export function preguntaCualCorreo(texto: string): boolean {
  const q = normalizar(texto);
  return !DE_PACIENTES.test(q) && /\b(no (me )?(recuerdo|acuerdo( de)?|se)|olvide|se me olvido)( (con|de))?( (que|cual|el|mi))* (correo|mail|email)\b|\b(que|cual) (era )?(mi |el )?(correo|mail|email) (me )?(registre|inscribi|use|puse|confirme|tengo)\b/.test(q);
}

/** «El código no sirve». */
export function preguntaCodigoNoSirve(texto: string): boolean {
  const q = normalizar(texto);
  return !DE_PACIENTES.test(q) && /\bcodigo\b/.test(q) && /\b(no (me )?(sirve|sirvio|funciona|funciono|acepta|acepto)|no es valido|invalido|vencio|vencido|expiro|incorrecto)\b/.test(q);
}

/** «¿Cómo pido otro código?». */
export function preguntaOtroCodigo(texto: string): boolean {
  const q = normalizar(texto);
  return !DE_PACIENTES.test(q) && /\b(otro|nuevo) codigo\b|\breenvi\w* (el )?(codigo|correo)\b|\b(enviar|mandar|pedir)\w* (el )?(codigo|correo) (de nuevo|otra vez)\b/.test(q);
}

/** Con sesión: preguntas sobre el correo de recuperación de la cuenta. */
export function preguntaMiCorreo(texto: string): boolean {
  const q = normalizar(texto);
  if (DE_PACIENTES.test(q)) return false;
  return (
    preguntaNoLlega(texto) ||
    preguntaRegistrado(texto) ||
    /\bcorreo (de )?recuperacion\b|\brecupera\w*\b.*\bcorreo\b|\bcorreo\b.*\brecupera\w*|\b(registr|confirm|verific)\w* (mi |el )?(correo|email|mail)\b/.test(q)
  );
}

/** «¿Cuánto cuesta?». Con sesión «precio» suele ser de un tratamiento: solo cuenta si habla de Citadent. */
/** Respaldo de los datos: texto fijo, sin prometer frecuencia ni tiempos. */
export const preguntaRespaldo = (texto: string) => /\b(respald\w*|backup|copias? de seguridad)\b/.test(normalizar(texto));

export function preguntaPrecio(texto: string, conSesion = false): boolean {
  const q = normalizar(texto);
  if (!conSesion) return /\b(precios?|cuanto (cuesta|vale|sale|cobran|se paga|hay que pagar)|costos?|tarifas?|mensualidad|suscripcion|descuentos?|gratis|gratuit[oa])\b/.test(q);
  return (
    /\b(mensualidad|suscripcion)\b/.test(q) ||
    (/\b(citadent|app|aplicacion|sistema|programa|plataforma)\b/.test(q) &&
      /\b(cuanto (cuesta|vale|sale|cobran|se paga|hay que pagar|tengo que pagar|debo pagar)|es gratis|es gratuit[oa]|tiene (algun )?costo|precios? de)\b/.test(q))
  );
}

/** Pregunta si habla con alguien de carne y hueso (no es pedir atención). */
export function preguntaSiEsPersona(texto: string): boolean {
  return /\b(eres|es usted|hablo con|estoy hablando con|me (esta )?(atiende|atendiendo|responde|respondiendo|contesta|contestando))( acaso)?( una?| alguna)? (persona|humano|humana|real|robot|bot|ia|inteligencia artificial|maquina)\b/.test(normalizar(texto));
}

/** Pide que lo atienda alguien o que se registre una solicitud. */
export function pidePersona(texto: string): boolean {
  const q = normalizar(texto);
  return (
    /\b(hablar|hablo|chatear|comunicar\w*|comunicame|contactar\w*|contactame|pasame|paseme|pasas|transfi\w*|deriva\w*)\b.{0,30}?\b(persona|humano|agente|asesor|alguien|soporte)\b/.test(q) ||
    /\b(quiero|necesito|quisiera|prefiero) (a )?(una |un )?(persona|humano|agente|asesor|soporte)\b/.test(q) ||
    /\b(soporte (avanzado|tecnico|humano)|segundo nivel)\b|\b(abre|abrir|crea|crear|registra|registrar|levanta|levantar)\w* (una |un |la |el )?(solicitud|ticket|reporte)\b/.test(q) ||
    /^(una |un )?(persona|humano|agente|asesor)( por favor)?$/.test(q)
  );
}

const RELLENO =
  /\b(hola|buenas|buenos|dias|tardes|noches|saludos|por|favor|gracias|necesito|quiero|quisiera|prefiero|puedo|puedes|podria|tengo|un|una|el|la|a|con|de|me|mi|hablar|hablo|chatear|comunicarme|comunicar|comunicame|contactar|contactarme|contactame|pasame|paseme|pasas|transferir|transfiereme|derivar|derivame|persona|humano|agente|asesor|alguien|real|soporte|avanzado|tecnico|solicitud|ticket|reporte|abre|abrir|crea|crear|registra|registrar|ayuda|ayudar|ayudame|atienda|atencion|problema|problemas|duda|consulta|pregunta|si|ok|vale|ya)\b/g;

/** ¿Dijo ya qué le pasa? Los saludos y el propio pedido de atención no cuentan. */
export const cuentaAlgo = (texto: string) => normalizar(texto).replace(RELLENO, " ").replace(/\s+/g, " ").trim().length >= 5;

/** «Ya probé y sigue igual». */
export function sigueIgual(texto: string): boolean {
  const q = normalizar(texto);
  return /\b(sigue|sigo|continua|queda) (igual|lo mismo)\b|\bsigue (fallando|sin funcionar|sin cargar|sin salir|sin guardar|sin abrir|el (mismo )?error|saliendo (el )?(mismo )?error)\b|\b(probe|intente|hice)\b.{0,40}\b(y nada|y no|igual|tampoco)\b|\bno (me )?(funciono|sirvio|resulto)\b|\b(todavia|aun) no (funciona|sale|carga|deja|guarda|abre)\b/.test(q);
}

/** El «sí» a la oferta de registrar una solicitud. */
export const esSi = (texto: string) =>
  /^(si|claro|dale|ok|okay|vale|bueno|de acuerdo|por favor|hazlo|registrala|registralo|pasalo|adelante)( (si|claro|por favor|gracias|hazlo|registrala|registralo|pasalo|registra la solicitud))*$/.test(normalizar(texto));

/** Ofrece una captura o foto (no confundir con subir fotos a la ficha de un paciente). */
export function ofreceImagen(texto: string): boolean {
  return /\b(captura|capturas|pantallazo|screenshot)\b|\b(te|les) (mando|envio|paso|adjunto|comparto)\b.{0,20}\b(foto|imagen)\b|\b(mandarte|enviarte|pasarte|adjuntarte)\b.{0,20}\b(foto|imagen)\b/.test(normalizar(texto));
}

/** No quiere más preguntas: se escala con lo que haya. */
export const noQuiere = (texto: string) =>
  /\b(no quiero (contestar|responder|mas preguntas|seguir)|sin (mas )?preguntas|ya (te )?lo dije|eso es todo|envialo|mandalo|registralo|(solo )?(envia|manda|registra|pasa)lo( asi| ya)?)\b/.test(normalizar(texto));

/** Lo resolvió por su cuenta antes de escalar. */
export const yaNoHaceFalta = (texto: string) => {
  const q = normalizar(texto);
  // «Ya funciona pero ahora no puedo cobrar» es otro problema, no una despedida.
  return /\b(ya (funciona|funciono|quedo|lo encontre|lo resolvi|esta resuelto)|olvidalo|ya no (hace falta|es necesario))\b/.test(q) && !/\bpero\b|\bahora no\b/.test(q);
};

/**
 * «Ya funcionó», «ya quedó»: lo da por resuelto sin dudas. Con «creo», «pero», «a veces», «todavía»… o preguntando no
 * cuenta: eso le llega a soporte.
 */
export function diceResuelto(texto: string): boolean {
  if (/[¿?]/.test(texto)) return false;
  let q = normalizar(texto);
  if (/\b(creo|parece|pero|casi|medio|a veces|todavia|aun|sigue|sigo|tampoco|no se si|si ya|cuando|hasta que|que ya)\b/.test(q)) return false;
  const yaNoSale = /\bya no (me )?(sale|aparece|da|pasa)( (el|ese|ningun|mas))?( (error|fallo|mensaje))?\b/;
  if (yaNoSale.test(q)) q = q.replace(yaNoSale, "ya funciona");
  if (/\b(no|nunca)\b/.test(q.replace(/^no (tranquilo|te preocupes) /, ""))) return false;
  return /\bya (me |se |lo )?(funciono|funciona|esta funcionando|quedo|arreglo|resolvio|soluciono|resolvi|solucione|arregle|esta (resuelto|solucionado|arreglado|funcionando|listo)|carga|sirve|sirvio|deja|pude|puedo)\b|\bya (lo encontre|(lo )?(encontre|vi|se) (cual|que|donde) (era|estaba))\b|\b(se (arreglo|resolvio|soluciono)|lo (resolvi|solucione|arregle)|problema resuelto)\b|^(quedo|funciono|resuelto|solucionado)( (ya|gracias|muchas gracias))*$/.test(q);
}

/** Solo cortesía («gracias», «ok ya»): no dice que se resolvió, así que no se cierra nada; se pregunta. */
export const soloCortesia = (texto: string) => /^(ok|vale|listo|ya|gracias|muchas|mil|bueno|perfecto)( (ok|vale|listo|ya|gracias|muchas|mil|bueno|perfecto))*$/.test(normalizar(texto));

const YA = "(ya )?(me )?((lo|la|los|las) )?";
const VISTO = "(vi|encontre|consegui|entendi|entiendo|pude|logre|salio|aparecio|quedo claro|sirvio)";
const TROZO = `(a+h+|oh|ok|okey|okay|vale|listo|perfecto|excelente|genial|super|chevere|fino|bien|muy bien|bueno|si|claro|dale|exacto|correcto|entendido|ya|(muchas |mil )?gracias( por (todo|(la|tu) (ayuda|explicacion|informacion|info)))?|muy amable|${YA}${VISTO}( (verlo|verla|hacerlo|entrar|guardarlo|abrirlo|encontrarlo|ver|hacer|guardar|abrir|encontrar))?|(era |es )?(justo )?eso( era)?)`;
const SOLO_CONFIRMA = new RegExp(`^${TROZO}( (y )?${TROZO})*$`);
const SENAL = new RegExp(`\\bgracias\\b|\\bya (me )?((lo|la|los|las) )?${VISTO}\\b|\\b(era (justo )?eso|eso era|me quedo claro|me sirvio|lo (pude|logre|vi|encontre|entendi))\\b`);

/** Todo el mensaje es «ya lo vi», «ya pude», «era eso», «sí, gracias»…: sin pregunta, sin negación y sin nada nuevo. */
export function yaLoTiene(texto: string): boolean {
  const q = normalizar(texto);
  return !/[¿?]/.test(texto) && SOLO_CONFIRMA.test(q) && SENAL.test(q);
}

/** Más amplio, solo como red de la IA: agradece o confirma, no pregunta, no pide nada ni cuenta una falla. */
export function agradeceOConfirma(texto: string): boolean {
  const q = normalizar(texto);
  if (/[¿?]/.test(texto) || reportaFalla(texto) || hablaDeFalla(texto) || yaProbo(texto)) return false;
  if (/\b(no|nunca|pero|sigue|sigo|tampoco|todavia|aun|como|donde|cuando|cuanto|quiero|necesito|puedo|quisiera|falta)\b/.test(q)) return false;
  return /\bgracias\b/.test(q) || SOLO_CONFIRMA.test(q);
}

/** «No, eso es todo» a «¿Te ayudo con algo más?». */
export const nadaMas = (texto: string) =>
  /^((no|gracias|muchas gracias)( |$))*((eso es todo|ya es todo|nada mas|por ahora|todo bien)( |$))?((muchas )?gracias)?$/.test(normalizar(texto)) && /\b(no|nada|todo|gracias)\b/.test(normalizar(texto));

/** Freno a la IA: «resuelto» solo vale si lo escrito habla de que algo se arregló (describir la falla no cuenta). */
export const hablaDeArreglo = (texto: string) => /\b(ya|funcion\w*|arregl\w*|resolv\w*|resuel\w*|solucion\w*|quit\w*|normal\w*|bien|listo|sirv\w*|pude)\b/.test(normalizar(texto));

/** Contestación a «¿Te funcionó?». «otra» = cuenta algo más. */
export function seResolvio(texto: string): "si" | "no" | "duda" | "otra" {
  const q = normalizar(texto);
  if (/^(muchas )?(gracias|ok|vale)( muchas)?( gracias)?$/.test(q)) return "duda";
  if (/^(no|todavia|todavia no|aun no|no quedo|no gracias|no esta resuelto|no quedo resuelto|nada|tampoco)$/.test(q)) return "no";
  const negado = /\b(no|pero|sigue|tampoco|casi)\b/.test(q);
  const si = /^(si\b.{0,40}\b(resuelto|solucionado|funciona|funciono|quedo|gracias|listo|perfecto)|((si|ya|claro) )*(me )?(quedo|esta|todo)? ?(resuelto|solucionado|funciona|funciono|sirvio|listo|perfecto|excelente)( (ya|bien))?( muchas)?( gracias)?$|((si|ya|claro) ?)+((muchas )?gracias)?$)/;
  return !negado && si.test(q) ? "si" : "otra";
}

/** Tras «¿Cierro la solicitud o…?». Solo se cierra si lo pide con palabras; null = otra cosa. */
export function cierraOSigue(texto: string): "cerrar" | "seguir" | "duda" | null {
  const q = normalizar(texto);
  if (/\bno (la |lo )?(cierr|cerr)\w*|\b(sigue|siguela|siga|revisa|revisala|revisando|dejala abierta|mejor no)\b|^no( gracias)?$/.test(q)) return "seguir";
  if (/\b(cierra|cierrala|cierralo|cierrela|cerrar|cerrarla|cerrala)\b|\bya no (hace falta|es necesario)\b/.test(q)) return "cerrar";
  return /^(si|ok|okay|dale|claro|vale|bueno|listo|gracias|muchas gracias)( (si|gracias|por favor))*$/.test(q) ? "duda" : null;
}

/** Sin IA: cómo contestó a lo que preguntó soporte (lo que sea claro; el resto lo decide la IA). */
export const soloAgradece = (texto: string) => /^(ok |vale |listo )?(muchas |mil )?gracias( por (todo|la ayuda))?$/.test(normalizar(texto)) || yaNoHaceFalta(texto);
export const seCulpa = (texto: string) => /\b(mi culpa|culpa mia|problema mio|soy yo|me equivoque|soy (un |una )?(torpe|desastre)|no sirvo|me rindo|dejalo asi)\b/.test(normalizar(texto));
export const noSabe = (texto: string) => /\b(no (lo )?se|no (lo )?recuerdo|no me acuerdo|ni idea|no estoy segur[oa])\b/.test(normalizar(texto));

/** Sin IA: ¿lo escrito puede ser una respuesta? Un saludo o un «ok» no lo son; «sí», «no» o «no sé», sí. */
export const pareceRespuesta = (texto: string) => !/^(hola|ok|vale|gracias|muchas gracias|buenas|buenos dias|buenas tardes|buenas noches)?$/.test(normalizar(texto));

/** Sin IA: preguntas fijas para completar una solicitud; se salta la que ya esté contestada. */
const DATOS: [RegExp, string][] = [
  [/\b(agenda|paciente|pacientes|caja|cobro|cobrar|papeleo|ajustes|cita|citas|historia|odontograma|periodontograma|archivo|firma|consentimiento|gasto|gastos|tasa|usuario|pantalla)\b/, "¿En qué pantalla pasa y qué estabas haciendo?"],
  [/\b(sale|salio|aparece|aparecio|error|mensaje|dice|queda|no (me )?(carga|abre|guarda|deja|sale|aparece|funciona))\b/, "¿Qué esperabas que pasara y qué salió? Si viste un mensaje, cópialo."],
  [/\b(desde|siempre|a veces|hoy|ayer|semana|cada vez)\b/, "¿Desde cuándo pasa? ¿Te ocurre siempre o solo a veces?"],
];
export function preguntaFija(dicho: string[], yaPreguntadas: string[]): string {
  const todo = normalizar(dicho.join(" "));
  return DATOS.find(([r, p]) => !r.test(todo) && !yaPreguntadas.some((t) => t.endsWith(p)))?.[1] ?? "";
}

/** «¿Cómo va mi caso?». Se contesta con el estado real, sin IA. */
export const preguntaCaso = (texto: string) =>
  /\b(como (va|sigue)|en que (va|esta)|que (paso|hay) (con|de)|estado de) (mi |la |el )?(caso|solicitud|ticket|reporte|problema)\b|\b(hay |alguna |tienen? )+novedad(es)?\b|^(y )?novedades$|\bya (lo |la )?(revisaron|vieron|arreglaron|resolvieron|tomaron)\b|\b(mi solicitud|mi caso) (como va|en que va|que)\b/.test(normalizar(texto));

/** Claramente otra consulta («¿cómo hago…?»), no una contestación sobre el caso. */
export function otraConsulta(texto: string): boolean {
  if (sigueIgual(texto)) return false;
  return /^¿/.test(texto.trim()) || /\?$/.test(texto.trim()) || /^(como (hago|puedo|se) |donde |puedo |se puede |otra (cosa|pregunta|duda)|una (pregunta|duda))/.test(normalizar(texto));
}

/** Claramente algo más del caso abierto. */
export const anadeAlCaso = (texto: string) =>
  /^(y )?(ademas|tambien|por cierto|se me olvido|otro dato)\b|\b(anade|agrega|anota)\w*\b.*\b(solicitud|caso|ticket)\b|\bsobre (mi|la|el) (solicitud|caso|ticket)\b/.test(normalizar(texto));

/** Suena a una falla, pero no se sabe si es la de la solicitud abierta. */
export const hablaDeFalla = (texto: string) =>
  !otraConsulta(texto) && /\b(error|falla|fallo|sale|salio|aparece|aparecio|no (me )?(guarda|carga|abre|deja|funciona|sale|aparece|muestra)|se (cierra|traba|congela|queda))\b/.test(normalizar(texto));

/** Contestación a «¿Es sobre la solicitud o es otra cosa?». */
export function esSobreElCaso(texto: string): boolean | null {
  const q = normalizar(texto);
  if (/\b(otra|otro|distint\w*|diferente|nada que ver)\b|^no\b/.test(q)) return false;
  return esSi(texto) || /\b(solicitud|lo mismo|el mismo|la misma|sobre (eso|esa|esta|ese|este)|es eso|es de eso)\b|^(eso|esa)\b/.test(q) ? true : null;
}

// Frases de la IA que dan por hecho (o prometen) un paso a soporte, un registro o un aviso. Sin IA de por medio: si las
// dice, el código hace el registro y pone su propia frase.
const PASADO = /(?<!\p{L})(pasé|registré|escalé|derivé|reporté|avisé|notifiqué|envié|mandé|anoté|creé|abrí|agregué|añadí|incluí)(?!\p{L})/iu;
const SOBRE = "(solicitud|caso|ticket|reporte|soporte|equipo|tecnicos?)";
const AFIRMA = [
  /\b(lo|la) (paso|pasare|pasamos|escalo|escalare|escalamos|derivo|derivare|reporto|reportare|transfiero)\b/,
  /\b(lo|la) (voy|vamos) a (pasar|registrar|escalar|derivar|reportar)\b/,
  /\b(voy|vamos) a (pasar|registrar|escalar|derivar|reportar)(lo|la)\b/,
  /\bte (avisare|avisaremos|contactare|contactaremos|contactaran|escribiran|llamaran|responderemos)\b/,
  new RegExp(`\\b(he|hemos|ha|han) (sido )?(pasad|registrad|escalad|derivad|reportad|avisad|notificad|informad|enviad|mandad|anotad|cread|abiert|agregad|anadid|incluid)\\w*\\b.*\\b${SOBRE}\\b`),
  new RegExp(`\\b(voy|vamos) a (pasar|registrar|escalar|reportar|avisar|notificar|informar|enviar|mandar|anotar|crear|abrir|agregar|anadir|incluir)\\w*\\b.*\\b${SOBRE}\\b`),
  new RegExp(`\\b(estoy|estamos) (pasando|registrando|escalando|derivando|avisando|enviando|creando|abriendo|anotando)\\b.*\\b${SOBRE}\\b`),
  new RegExp(`\\b(paso|registro|envio|mando|anoto|creo|abro|reporto|aviso|avisamos) (esto |ahora )?(a|al|tu|una|la) (\\w+ )?${SOBRE}\\b`),
  new RegExp(`\\b(lo|la) (registro|envio|mando|anoto|incluyo|agrego)\\b.*\\b${SOBRE}\\b`),
  new RegExp(`\\b${SOBRE}( avanzado| tecnico)?( ya)? (ha sido |fue |esta |estan |quedo |queda |ha quedado )(registrad|enviad|cread|abiert|anotad|avisad|notificad|informad|enterad|al tanto|revisando)`),
  /\b(equipo|soporte)( avanzado)?( ya)? (te )?(contactara|respondera|escribira|llamara|avisara)\b/,
];

export function afirmaHecho(respuesta: string): boolean {
  return respuesta.split(/(?<=[.!?;])\s+|\n+/).some((frase) => {
    // Preguntar u ofrecer no es afirmar: «¿lo paso?», «si sigue igual, lo paso», «puedo pasarlo».
    if (frase.includes("¿") || /(?<!\p{L})si(?!\p{L})/iu.test(frase)) return false;
    const q = normalizar(frase);
    if (/\b(puedo|podemos|podria|quieres|deseas|prefieres|quiere que|(responde|contesta|escribe|dime) si)\b|\bno (lo |la |se |te )?(he|hemos|voy|vamos|puedo)\b/.test(q)) return false;
    return AFIRMA.some((r) => r.test(q)) || (PASADO.test(frase) && /\b(lo|la|ya|tu|solicitud|soporte|equipo|caso)\b/.test(q));
  });
}

export const diceQueProbo = (texto: string) =>
  /\bya (lo |la |los |las |le )?(hice|probe|intente|recargue|actualice|reinicie|revise|cerre|borre|verifique|he (hecho|probado|intentado))\b|\b(hice|probe|intente) (eso|todo|esos pasos|lo que (me )?(dices|dijiste))\b/.test(normalizar(texto));

/** «Ya probé y nada», «ya hice eso», «ya recargué», «sigue igual». */
export const yaProbo = (texto: string) => sigueIgual(texto) || diceQueProbo(texto);

/** Confirma los pasos dados sin nombrar cuál: «ya hice eso», «ya probé y nada». */
export const confirmaPasos = (texto: string) => /\b(hice|probe|intente)( (ya )?(eso|esto|todo|esos pasos)| y (nada|no)| lo que)\b|^(si )?ya (lo )?(hice|probe|intente)( todo)?$/.test(normalizar(texto));

export const reportaFalla = (texto: string) =>
  /\bno (me )?(esta |estan )?(cargando|carga|cargan|sale|salen|muestra|aparece|aparecen|guarda|abre|deja|funciona|actualiza)\b|\b(sale|queda|quda|esta|sigue) (vaci[ao]|en blanco|en cero)\b|\bnada (no )?(sale|aparece|carga|muestra)\b/.test(normalizar(texto));

const COSAS = [/agenda|cita/, /paciente/, /cobr|pago/, /bcv|tasa/, /gasto/, /factura/, /respaldo/, /archivo|foto|radiograf/, /firma|consentimiento/, /whatsapp|recordatorio/, /contrasena|clave|codigo/, /papeleo/];
const cosas = (texto: string) => COSAS.flatMap((r, i) => (r.test(normalizar(texto)) ? [i] : []));

/** La misma falla contada dos veces: las dos son fallas y no hablan de cosas distintas. */
export function mismaFalla(antes: string, ahora: string): boolean {
  if (!reportaFalla(antes) || !reportaFalla(ahora)) return false;
  const [a, b] = [cosas(antes), cosas(ahora)];
  return !a.length || !b.length || a.some((i) => b.includes(i));
}

/** Palabras que dicen qué hay que hacer, con los sinónimos juntos, para notar un paso repetido con otras palabras. */
function claves(paso: string): Set<string> {
  const SOBRA = /^(el|la|los|las|un|una|unos|unas|de|del|en|y|o|a|al|que|con|por|para|se|lo|le|su|tu|si|es|esta|estas|vez)$/;
  const IGUALES: [RegExp, string][] = [[/^(recarg|actualiz|refresc)/, "recargar"], [/^(puls|toc|presion|oprim|clic)/, "pulsar"], [/^(revis|verific|comprueb|comprob|mira)/, "revisar"], [/^(cierr|cerr|desconect|salir$|sal$)/, "salir"]];
  return new Set(normalizar(paso).split(" ").filter((p) => p && !SOBRA.test(p)).map((p) => IGUALES.find(([r]) => r.test(p))?.[1] ?? p.slice(0, 5)));
}

export function repitePaso(nuevo: string, dados: string[]): boolean {
  const a = claves(nuevo);
  return dados.some((dado) => {
    const b = claves(dado);
    const comunes = [...a].filter((p) => b.has(p)).length;
    const [menor, mayor] = [Math.min(a.size, b.size), Math.max(a.size, b.size)];
    return comunes / (a.size + b.size - comunes) >= 0.6 || (menor >= 2 && comunes === menor && mayor - menor <= 2);
  });
}

// Estado de la plataforma. Solo cuenta el mensaje entero: «tengo un problema con…» o «no me deja cobrar» no encajan.
const SUJ = "(?:(?:(?:la|el) )?(?:plataforma|app|aplicacion|pagina|web|sistema|servidor|servicio)|citadent)";
const PANTALLA = "(?:(?:(?:la|el|los|las) )?(?:agenda|caja|pacientes|cobros|gastos|papeleo|reportes|ajustes|usuarios|tasa(?: bcv)?|correo|respaldos?))";
const CUANDO = "(?: (?:recientemente|ultimamente|recientes?|hoy|ayer|anoche|anteayer|ahora(?: mismo)?|antes|hace poco|hace rato|esta (?:semana|manana|tarde|noche)|(?:en )?estos dias|(?:en )?los ultimos dias|la semana pasada|(?:el |este )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|fin de semana)))*";
const PROB = "(?:problemas|fallas|fallos|errores|inconvenientes|caidas|interrupciones|averias|incidencias|incidentes|problema|falla|fallo|error|inconveniente|caida|interrupcion|averia|incidencia|incidente)";
const PLURAL = /\b(problemas|fallas|fallos|errores|inconvenientes|caidas|interrupciones|averias|incidencias|incidentes)\b/;
const HAY = "(?:hay|hubo|ha habido|tienen|tienes|tuvieron|han tenido|estan teniendo|existen?|se (?:ha |han )?(?:reportado|registrado|presentado)|se (?:registro|registraron|presento|presentaron|reporto|reportaron))";
const ALGUN = "(?:algun|alguna|algunos|algunas)";
const todo = (patron: string) => new RegExp(`^${patron}$`);
const CAIDA = [
  todo(`(?:se )?(?:ha )?(?:cayo|caid[oa]|(?:esta|estuvo|estaba|sigue) caid[oa])(?: (?:${SUJ}|esto|todo))?${CUANDO}`),
  todo(`(?:${SUJ}|esto|todo) (?:se (?:ha )?(?:cayo|caido)|(?:esta|estuvo|estaba|sigue) caid[oa])${CUANDO}`),
];
const FUNCIONA = [
  todo(`(?:(?:${SUJ}|todo|esto) )?(?:esta )?(?:funciona|funcionando)(?: (?:todo|esto))?(?: (?:bien|correctamente|normal|normalmente|ok))?(?: ${SUJ})?${CUANDO}`),
  todo(`${SUJ} (?:esta )?(?:bien|operativ[oa]|en linea|arriba|ok|normal)${CUANDO}`),
];
const COMO = todo(`(?:como (?:esta|anda|va|sigue)|(?:cual es el )?estado (?:de|del))(?: (?:de )?)?(?: )?${SUJ}${CUANDO}`);

export type PreguntaEstado = "problema" | "caida" | "funciona" | "como";

/** «¿Algún problema recientemente?», «¿está caído?», «¿funciona bien?». Se contesta con el registro, nunca con la IA. */
export function preguntaEstado(texto: string): PreguntaEstado | null {
  const pregunta = /[¿?]/.test(texto);
  const q = normalizar(texto)
    .replace(/^(?:(?:hola|buenas|buenos dias|buenas tardes|buenas noches|oye|disculpa|disculpe|doctora|una consulta|consulta|una pregunta) )+/, "")
    .replace(/(?: (?:por favor|gracias|doctora))+$/, "");
  if (CAIDA.some((r) => r.test(q))) return "caida";
  if (COMO.test(q)) return "como";
  // «Funciona bien» sin signos puede ser que lo confirma: tiene que preguntarlo.
  if (pregunta && FUNCIONA.some((r) => r.test(q))) return "funciona";
  const con = new RegExp(`^${HAY} (?:(?:${ALGUN}|un|una) )?${PROB}(?: (?:con|en|de) (${SUJ}|${PANTALLA}))?${CUANDO}$`).exec(q);
  if (con) {
    // «Hay un error» sin preguntar es contar una falla.
    const general = !con[1] || new RegExp(`^${SUJ}$`).test(con[1]);
    return pregunta || (general && (PLURAL.test(q) || new RegExp(`\\b${ALGUN}\\b`).test(q))) ? "problema" : null;
  }
  if (todo(`${ALGUN} ${PROB}(?: (?:con|en|de) ${SUJ})?${CUANDO}`).test(q)) return "problema";
  if (todo(`${PROB} (?:recientes?|recientemente|ultimamente)(?: (?:con|en|de) ${SUJ})?`).test(q)) return "problema";
  if (!pregunta) return null;
  if (todo(`${PROB}(?: (?:con|en|de) ${SUJ})?${CUANDO}`).test(q)) return "problema";
  if (todo(`(?:(?:${SUJ}|algo) )?(?:esta |estan |ha |a )?(?:fallando|fallado|fallo)(?: algo)?(?: ${SUJ})?${CUANDO}`).test(q)) return "problema";
  return null;
}

// Cierres naturales. Todo el mensaje tiene que ser despedida: con «pero», «menos» o cualquier otra cosa ya no lo es.
const ADIOS_TROZO = "(?:no|ninguno|ninguna|ningun problema|nada(?: mas)?|(?:si )?(?:eso |ya )?(?:es|era|seria) todo|(?:era )?solo eso|todo (?:esta )?(?:bien|en orden|perfecto|ok|excelente|claro)|estamos bien|estoy bien|(?:por )?(?:ahora|el momento)(?: no)?|de momento|(?:muchas |mil )?gracias(?: por (?:todo|la ayuda|la atencion|tu ayuda))?|muy amable|listo|ok|okay|okey|vale|perfecto|excelente|genial|chevere|fino|muy bien|bien|super|dale|ya|tranquil[oa]|no hace falta|no necesito (?:nada(?: mas)?|mas nada)|hasta (?:luego|manana|pronto)|chao|adios|nos vemos|feliz (?:dia|tarde|noche)|que (?:estes|tengas) (?:un |una )?(?:buen|buena|feliz) (?:dia|tarde|noche)|igualmente|saludos)";
const ADIOS = new RegExp(`^${ADIOS_TROZO}(?: (?:y )?${ADIOS_TROZO})*$`);
/** «Gracias», «ok» o «no» a secas no bastan: hace falta algo que dé por terminado. */
const TERMINA = /\b(ninguno|ninguna|ningun problema|nada mas|(?:es|era|seria) todo|solo eso|todo (?:esta )?(?:bien|en orden|perfecto|ok|excelente|claro)|por ahora|por el momento|de momento|perfecto|excelente|genial|chevere|hasta (?:luego|manana|pronto)|chao|adios|nos vemos|feliz (?:dia|tarde|noche)|no hace falta|no necesito)\b|\b(no|listo|ok|okay|okey|vale|ya|dale|bien)\b.*\bgracias\b|^nada$/;

export function esCierreNatural(texto: string): boolean {
  const q = normalizar(texto);
  return !/[¿?]/.test(texto) && ADIOS.test(q) && TERMINA.test(q);
}

/** ¿Lo último que se preguntó espera una respuesta concreta? «¿Algo más?» o «¿qué necesitas?» no. */
export function preguntaPendiente(ultima: string): boolean {
  const u = ultima.match(/¿[^¿?]*\?/g)?.at(-1);
  return Boolean(u) && !/(te ayudo (con|en) (algo|alguna otra cosa)|en que (mas )?(te )?(puedo )?ayud|te puedo ayudar|algo mas|alguna otra (duda|cosa|pregunta|consulta)|que te gustaria|que necesitas|como te ayudo)/.test(normalizar(u!));
}

/** Frases que afirman o niegan cómo está o estuvo la plataforma: eso solo lo dice el registro. */
const AFIRMA_ESTADO =
  /\bno (tengo|veo|encuentro|me consta|consta|se ha registrado|se han registrado|se registra|se registran)( (registro|constancia|reportes?))?( de)?( (ningun|ninguna|algun|alguna))? (problemas?|fallas?|fallos?|caidas?|inconvenientes?|interrupciones?|incidencias?)\b|\bno hay (registros? de |ningun |ninguna )(problemas?|fallas?|fallos?|caidas?|inconvenientes?|interrupciones?|incidencias?)\b|\bno hay (problemas|fallas|fallos|caidas|interrupciones|incidencias)\b|\b(no )?(ha habido|hubo|se presentaron|hemos tenido) (\w+ )?(problemas?|fallas?|caidas?|interrupciones?|incidencias?)\b|\b(la plataforma|el sistema|el servidor|la app|la aplicacion|citadent|el servicio)( (esta|estuvo|sigue|ha estado))? (funcionando|funciona|caid[oa]|operativ[oa]|sin problemas|bien|normal)\b|\btodo (esta )?(funcionando|funciona) (bien|correctamente|con normalidad)\b/;

/** Quita esas frases de una respuesta de la IA, línea por línea. */
export function sinAfirmarEstado(respuesta: string): string {
  return respuesta
    .split("\n")
    .map((linea) =>
      linea
        .split(/(?<=[.!?])\s+/)
        .filter((f) => f.includes("¿") || /^\W*si\b/i.test(f) || !AFIRMA_ESTADO.test(normalizar(f)))
        .join(" "),
    )
    .filter((linea) => linea.replace(/^\d+[.)]\s*/, "").trim())
    .join("\n");
}
