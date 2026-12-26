import { audit, newId, UserError, type User } from "@/lib/core";
import { type Query, sql, transaction } from "@/lib/db";
import { buscarRespuesta, guiaDe, normalizar } from "./kb";
import { correoDe } from "@/lib/email-reset";
import { pistaCorreo } from "@/lib/equipo";
import { CONTACTO, correoActivo, MAX_POR_CORREO, MINUTOS, REMITENTE_CORREO } from "@/lib/mail";
import { iaActiva, preguntarDato, preguntarIA, preguntarRespuesta, type TipoRespuesta, type Turno } from "./ai";
import { cabecera, type Contexto } from "./contexto";
import { alternativa, pideDatoAjeno, preguntaTasa, preguntaVersion, SIN_DATOS_AJENOS, textoTasa, textoVersion } from "./datos";
import { bloques, esPreguntaDeAlgoMas, esPreguntaDeCierre, esSaludo, preguntaSaludo, saludoCordial, saludoHora, SEGUIMOS, soloSaluda } from "./forma";
import { shortName } from "@/lib/messages";
import { estadoParaChat, lineaDe, registroReciente } from "./diagnostico";
import { confirmaPasos, diceQueProbo, mismaFalla, repitePaso, reportaFalla, yaProbo, afirmaHecho, anadeAlCaso, cierraOSigue, diceResuelto, hablaDeArreglo, noSabe, seCulpa, soloAgradece, cuentaAlgo, esSi, esSobreElCaso, hablaDeFalla, noQuiere, otraConsulta, preguntaCaso, ofreceImagen, pareceRespuesta, pidePersona, preguntaFija, preguntaMiCorreo, preguntaPrecio, preguntaRespaldo, preguntaSiEsPersona, seResolvio, sigueIgual, yaNoHaceFalta, soloCortesia, nadaMas, yaLoTiene, agradeceOConfirma, esCierreNatural, preguntaEstado, preguntaPendiente, sinAfirmarEstado } from "./preguntas";
import { taparSalida } from "./public";
import { redact } from "./redact";
import { type Caso, casoDe, estadoDe, type Fila, FILA, hora } from "./seguimiento";
import { ANOTADO_PROBADO, POR_PROBAR, AGREGADO, ANTES_DE_PASARLO, cierroSeguro, cierroSolicitud, quedoAlgoMas, conGustoAlgoMas, despedida, esCierre, esDespedida, CON_GUSTO, QUE_FALTA, SEGUIMOS_CUENTA, CUENTAME, despedidaVariada, CIERRO_O_SIGO, CONTESTO, DUDA_CASO, NO_SABE, OFRECER, OLVIDADO, PEDIR_DETALLE, PREGUNTA_RESUELTO, COPIAS, PRECIOS, REABIERTA, REPREGUNTA, SE_CULPA, SIGO, SIGUE_ABIERTA, SIN_IMAGENES, SOY_IA } from "./textos";

export { OFRECER, PEDIR_DETALLE };

export const CATEGORIAS = ["uso", "error", "whatsapp", "agenda", "facturacion", "otro"] as const;
export type Categoria = (typeof CATEGORIAS)[number];

const MAX_MENSAJES_USUARIO = 20;
const VENTANA_MINUTOS = 10;
const MAX_TICKETS_ABIERTOS = 5;
const MAX_PREGUNTAS = 3; // para completar una solicitud
const SIN_CERRAR = "status in ('abierto','espera_cliente','en_curso')";
// Con la solución enviada ya no se le suma nada sin que sea claramente del caso: un problema distinto abre otra.
const ADMITE = "status in ('abierto','espera_cliente')";
/** Al volver a quedar en manos de soporte se anota desde cuándo (para avisarle una sola vez). */
const VUELVE = "turno_at = case when status='abierto' then turno_at else now() end, novedad_at = now(), cierre_preguntado_at = null";
const MAX_RESUMEN_TOTAL = 5000; // lo que puede crecer una solicitud al sumarle cosas

/** Solo el dueño (mismo usuario y clínica) puede escribir en un chat. */
async function esChatPropio(user: User, chatId: string): Promise<boolean> {
  const rows = await sql<{ id: string }>("select id from support_chats where id=$1 and user_id=$2 and clinic_id=$3", [chatId, user.id, user.clinicId]);
  return rows.length > 0;
}

/** Lo que promete Privacidad: chats (y sus mensajes, por cascada) sin actividad en 30 días. Las solicitudes quedan. */
export async function borrarAntiguos() {
  await sql(`delete from support_chats c where c.created_at < now() - interval '30 days'
    and not exists (select 1 from support_messages m where m.chat_id = c.id and m.created_at > now() - interval '30 days')`);
}

/** Tope de llamadas a la IA en 24 horas (todas las clínicas), para acotar el gasto. Se cuenta en la bitácora. */
async function hayCupoIA(user: User, chatId: string): Promise<boolean> {
  const limite = Number(process.env.SUPPORT_AI_DAILY_LIMIT || 200);
  const [{ n }] = await sql<{ n: number }>("select count(*)::int as n from audit_log where action='soporte.ia' and at > now() - interval '24 hours'");
  if (!(n < limite)) return false;
  await audit(sql, user, "soporte.ia", "support_chat", chatId);
  return true;
}

/** Lo único que ve el usuario al registrar o completar una solicitud. */
export function avisoTicket(n: string, existente: boolean): string {
  return existente
    ? AGREGADO
    : `¡Listo! Recibimos tu solicitud n.º ${n}. Te responderemos en menos de lo que sacas una muela 🦷`;
}

const recortar = (t: string) => (t.length > MAX_RESUMEN_TOTAL ? `${t.slice(0, 1000)}\n[…]\n${t.slice(-3900)}` : t);

/** Añade a una solicitud las líneas que todavía no tiene, sin crecer sin límite. */
function sumar(resumen: string, nuevo: string): string {
  const hay = new Set(resumen.split("\n").map((l) => l.replace(/^\+ /, "")));
  return recortar(nuevo.split("\n").reduce((total, l) => (!l || hay.has(l) ? total : `${total}\n+ ${l}`), resumen));
}

type Salida = { texto: string; recogida?: string };

/** Lo que se muestra (con el nombre) y lo que se guarda (sin él). */
type Fija = { ver: string; guardar: string };
const nombrando = (user: User, f: (nombre: string) => string): Fija => ({ ver: f(shortName(user.fullName).slice(0, 40)), guardar: f("") });
const adios = (user: User, cerrada: boolean) => nombrando(user, (n) => despedida(n, saludoHora(new Date()), cerrada));

const SIN_DETALLE = "Pidió atención de soporte sin dar detalle.";
const enUnaLinea = (t: string) => t.replace(/\s*\n\s*/g, " ");

type Solicitud = { id: string; numero: string; summary: string; status: string };

/** Vuelve a manos de soporte con lo nuevo. Si se rechazó una solución, la etapa empieza de cero. */
async function devolver(q: Query, user: User, s: Solicitud, lineas: string, { rechazada = false, accion = "soporte.ticket_agregado" } = {}) {
  await q(
    `update support_tickets set ${VUELVE}, status='abierto', summary=$2, resolved_at=null${rechazada ? ", etapa=null, etapa_at=null" : ""} where id=$1`,
    [s.id, sumar(s.summary, lineas)],
  );
  await audit(q, user, accion, "support_ticket", s.id);
}

/** Cierra por decisión del cliente: no queda ningún aviso ni recordatorio pendiente. */
async function cerrarPorCliente(q: Query, user: User, s: Solicitud, lineas = "") {
  await q("update support_tickets set status='resuelto', resolved_at=now(), summary=$2 where id=$1", [s.id, sumar(s.summary, [lineas, "Cerrada por el cliente"].filter(Boolean).join("\n"))]);
  await sinAvisos(q, s.id);
  await audit(q, user, "soporte.ticket_resuelto", "support_ticket", s.id);
}

async function sinAvisos(q: Query, ticketId: string) {
  await q("update support_messages set avisar=null where ticket_id=$1 and avisar is not null", [ticketId]);
  await q("update support_avisos set pendiente_hasta=null where ticket_id=$1", [ticketId]);
}

/** La solicitud sin cerrar de esta conversación, con la fila tomada. */
async function sinCerrar(q: Query, user: User, chatId: string, estados = SIN_CERRAR): Promise<Solicitud | undefined> {
  return (await q<Solicitud>(`select id, numero, summary, status from support_tickets where chat_id=$1 and user_id=$2 and ${estados} order by created_at desc limit 1 for update`, [chatId, user.id]))[0];
}

/** Se pregunta si se cierra: se anota lo que contó, sin despertar a soporte ni seguir recordándole. null = no hay solicitud. */
async function preguntarCierre(user: User, chatId: string, lineas: string): Promise<Fija | null> {
  return transaction(async (q) => {
    const s = await sinCerrar(q, user, chatId);
    if (!s) return null;
    await q("update support_tickets set summary=$2, cierre_preguntado_at=now(), pausa_at=null where id=$1", [s.id, sumar(s.summary, lineas)]);
    await sinAvisos(q, s.id);
    return nombrando(user, (n) => cierroSolicitud(n, s.numero));
  });
}

/**
 * Dice que ya se resolvió: lo lleva el código. Con solicitud abierta en esta conversación se pregunta si se cierra;
 * sin ella, si necesita algo más. Nunca se cierra aquí.
 */
async function resuelto(user: User, chatId: string, texto: string): Promise<Fija> {
  return (await preguntarCierre(user, chatId, `Dice que se resolvió: ${enUnaLinea(texto)}`)) ?? nombrando(user, quedoAlgoMas);
}

/** Contestación a «¿Cierro tu solicitud?». Solo un sí claro cierra; con duda se vuelve a preguntar. */
async function confirmarCierre(user: User, chatId: string, texto: string): Promise<Fija | string | null> {
  const q0 = normalizar(texto);
  const que = cierraOSigue(texto);
  const no = que === "seguir" || sigueIgual(texto) || /\b(no|todavia|aun|pero|sigue|tampoco|creo|espera)\b/.test(q0);
  const si = !no && (que === "cerrar" || /^(si|claro|dale|adelante|de acuerdo)\b/.test(q0) || diceResuelto(texto));
  if (!si && !no && otraConsulta(texto)) return null;
  return transaction(async (q) => {
    const s = await sinCerrar(q, user, chatId);
    if (!s) return null;
    if (no) {
      await devolver(q, user, s, `Respuesta: ${enUnaLinea(texto)}`);
      return QUE_FALTA;
    }
    if (!si && soloCortesia(texto)) return cierroSeguro(s.numero);
    if (!si) {
      await devolver(q, user, s, `Respuesta: ${enUnaLinea(texto)}`);
      return SIGO;
    }
    // Lo que añadió al «sí» suele ser cómo se arregló.
    const contado = q0.replace(/\b(si|claro|dale|ok|okay|vale|listo|ya|por favor|gracias|muchas|cierrala|cierralo|cierra|la solicitud|adelante|de acuerdo)\b/g, "").trim();
    await cerrarPorCliente(q, user, s, contado.length >= 4 ? `Cómo se resolvió: ${enUnaLinea(texto)}` : "");
    return adios(user, true);
  });
}

/** «Olvídalo», «ya no hace falta»: puede no estar resuelto, así que se pregunta. */
async function preguntarCierreSuave(user: User, chatId: string, texto: string): Promise<string | null> {
  return transaction(async (q) => {
    const s = await sinCerrar(q, user, chatId, ADMITE);
    if (!s) return null;
    await q("update support_tickets set summary=$2, cierre_preguntado_at=now(), pausa_at=null where id=$1", [s.id, sumar(s.summary, `Dice que ya no hace falta: ${enUnaLinea(texto)}`)]);
    await sinAvisos(q, s.id);
    return CIERRO_O_SIGO;
  });
}

/** Cómo se anota junto a la respuesta y qué se le contesta. */
const CLASES: Record<TipoRespuesta | "no_quiso", { etiqueta: string; frase: string }> = {
  contesta: { etiqueta: "contestó", frase: CONTESTO },
  no_sabe: { etiqueta: "no sabe", frase: NO_SABE },
  se_culpa: { etiqueta: "se culpa o se rinde", frase: SE_CULPA },
  solo_agradece: { etiqueta: "solo agradece o dice que ya no hace falta", frase: CIERRO_O_SIGO },
  a_medias: { etiqueta: "contestó a medias", frase: CONTESTO },
  resuelto: { etiqueta: "dice que se resolvió", frase: CONTESTO },
  no_quiso: { etiqueta: "no quiso contestar", frase: NO_SABE },
};

/** La IA solo clasifica; lo evidente y el modo sin IA se deciden con código. */
async function clasificar(user: User, chatId: string, pregunta: string, texto: string, dicho: string): Promise<{ tipo: TipoRespuesta | "no_quiso"; falta: string }> {
  if (noQuiere(texto)) return { tipo: "no_quiso", falta: pregunta };
  if (soloAgradece(texto)) return { tipo: "solo_agradece", falta: "" };
  const ia = iaActiva() && (await hayCupoIA(user, chatId)) ? await preguntarRespuesta(pregunta, dicho) : null;
  if (ia) return ia.tipo === "resuelto" && !hablaDeArreglo(texto) ? { tipo: "contesta", falta: "" } : ia;
  if (seCulpa(texto)) return { tipo: "se_culpa", falta: "" };
  if (noSabe(texto)) return { tipo: "no_sabe", falta: "" };
  return pareceRespuesta(texto) ? { tipo: "contesta", falta: "" } : { tipo: "a_medias", falta: pregunta };
}

/**
 * Lo que escribe el cliente cuando su solicitud espera algo de él: una pregunta de soporte o la confirmación de una
 * solución. Los estados los cambia este código, nunca el texto de la IA. null = es otra cosa o no hay nada esperando.
 */
async function seguirSolicitud(user: User, chatId: string, texto: string, ultimo: string, ultimoDe: string | null): Promise<Fija | string | null> {
  const [pendiente] = await sql<Solicitud>(
    `select id, numero, summary, status from support_tickets where chat_id=$1 and user_id=$2 and status in ('espera_cliente','en_curso') order by (status='espera_cliente') desc, created_at desc limit 1`,
    [chatId, user.id],
  );
  const respuesta = `Respuesta: ${enUnaLinea(texto)}`;
  if (!pendiente) {
    // Recién cerrada por el cliente y resulta que no: se reabre la misma.
    if (!esCierre(ultimo) || !(seResolvio(texto) === "no" || sigueIgual(texto))) return null;
    return transaction(async (q) => {
      const [s] = await q<Solicitud>("select id, numero, summary, status from support_tickets where chat_id=$1 and user_id=$2 and status='resuelto' order by resolved_at desc limit 1 for update", [chatId, user.id]);
      if (!s) return null;
      await devolver(q, user, s, respuesta, { rechazada: true, accion: "soporte.ticket_reabierto" });
      return REABIERTA;
    });
  }

  let resuelta: "si" | "no" | "duda" | "otra" = "otra";
  if (pendiente.status === "en_curso") {
    // ¿Se le acaba de preguntar si funcionó? Si soporte terminó con otra pregunta, un «sí» no basta para cerrar.
    const ultimaPregunta = normalizar(ultimo.slice(ultimo.lastIndexOf("¿")));
    const preguntado = ultimo.endsWith(PREGUNTA_RESUELTO) || (ultimoDe === pendiente.id && /funcion|resolv|resuelt|sirvi|solucion|quedo/.test(ultimaPregunta));
    resuelta = sigueIgual(texto) ? "no" : diceResuelto(texto) ? "si" : seResolvio(texto);
    if (resuelta === "otra" && yaProbo(texto)) {
      if (/\b(nada|no|igual|sigue|tampoco)\b/.test(normalizar(texto))) resuelta = "no";
      else return `${POR_PROBAR} ${PREGUNTA_RESUELTO}`;
    }
    if (!preguntado && /^(si|no|ya|listo|gracias|ok|vale)( gracias)?$/.test(normalizar(texto))) return ultimoDe === pendiente.id ? PREGUNTA_RESUELTO : null;
    if (resuelta === "otra" && !(preguntado && /^(no|sigue|todavia|aun|tampoco)\b/.test(normalizar(texto)))) {
      return otraConsulta(texto) ? null : DUDA_CASO;
    }
  } else if (otraConsulta(texto)) return null; // pregunta otra cosa: la de soporte sigue esperando

  // ¿Cómo contestó? Como mucho una repregunta por pregunta; después pasa lo que haya, anotando lo que faltó.
  let clase: keyof typeof CLASES | null = null;
  let falta = "";
  let sinContestar = "";
  if (pendiente.status === "espera_cliente") {
    const [p] = await sql<{ body: string; created_at: Date }>("select body, created_at from support_messages where ticket_id=$1 and role='equipo' and aviso is null order by created_at desc limit 1", [pendiente.id]);
    if (p) {
      const desde = [chatId, new Date(p.created_at).toISOString()];
      const [repregunta] = await sql<{ body: string }>(`select body from support_messages where chat_id=$1 and role='ayuda' and created_at >= $2 and body like '${REPREGUNTA}%' limit 1`, desde);
      // Tras la repregunta se juzga todo lo que ha escrito desde la pregunta.
      const dicho = repregunta ? (await sql<{ body: string }>("select body from support_messages where chat_id=$1 and role='usuario' and created_at >= $2 order by created_at", desde)).map((m) => m.body).join("\n") : texto;
      const c = await clasificar(user, chatId, p.body, texto, dicho);
      clase = c.tipo;
      if (c.tipo === "a_medias" && !repregunta) falta = c.falta;
      else if (c.tipo === "a_medias") sinContestar = c.falta;
      else if (c.tipo === "no_quiso") sinContestar = repregunta ? repregunta.body.slice(REPREGUNTA.length).trim() : p.body;
    }
  }
  // Contestar que sí funcionó tampoco cierra por sí solo: se pregunta.
  if (clase === "resuelto" || resuelta === "si") return preguntarCierre(user, chatId, `Dice que se resolvió: ${enUnaLinea(texto)}`);
  // La respuesta llega entera a soporte, con la clasificación al lado.
  const anotada = clase ? `${respuesta} [${CLASES[clase].etiqueta}]` : respuesta;

  return transaction(async (q) => {
    // Se vuelve a leer con la fila tomada: dos mensajes a la vez se anotan los dos.
    const [s] = await q<Solicitud>("select id, numero, summary, status from support_tickets where id=$1 for update", [pendiente.id]);
    if (s.status === "en_curso" && resuelta === "duda") return PREGUNTA_RESUELTO;
    if (falta && s.status === "espera_cliente") {
      await q("update support_tickets set summary=$2, pausa_at=null, novedad_at=now() where id=$1", [s.id, sumar(s.summary, anotada)]);
      return `${REPREGUNTA}\n${falta}`;
    }
    await devolver(q, user, s, sinContestar ? `${anotada}\nSin contestar: ${enUnaLinea(sinContestar)}` : anotada, { rechazada: pendiente.status === "en_curso" });
    if (clase) return CLASES[clase].frase;
    return resuelta === "no" ? REABIERTA : avisoTicket(s.numero, true);
  });
}

/** Contestación a «¿Cierro la solicitud o prefieres que lo siga revisando?». Nunca se cierra por suposición. */
async function cerrarOSeguir(user: User, chatId: string, texto: string): Promise<Fija | string | null> {
  const que = cierraOSigue(texto);
  if (que !== "cerrar") return que === "seguir" ? SIGO : que === "duda" ? SIGUE_ABIERTA : null;
  return transaction(async (q) => {
    const s = await sinCerrar(q, user, chatId);
    if (!s) return null;
    await cerrarPorCliente(q, user, s);
    return adios(user, true);
  });
}

/** «¿Cómo va mi caso?»: el estado real de la solicitud de esta conversación (o la última). */
async function comoVa(user: User, chatId: string): Promise<string | null> {
  const [t] = await sql<Fila & { pregunta: string | null }>(
    `select ${FILA}, (select body from support_messages m where m.ticket_id = t.id and m.role='equipo' and m.aviso is null order by m.created_at desc limit 1) as pregunta
     from support_tickets t where user_id=$1 and clinic_id=$2 order by (status <> 'resuelto') desc, (chat_id = $3) desc, created_at desc limit 1`,
    [user.id, user.clinicId, chatId],
  );
  if (!t) return null;
  const cambio = `(último cambio ${hora(t.cambio)})`;
  if (t.status === "espera_cliente") return `Me falta que respondas esto ${cambio}:\n${t.pregunta ?? ""}`;
  if (t.status === "en_curso") return `Te envié una solución ${cambio}. ${PREGUNTA_RESUELTO}`;
  if (t.status === "resuelto") return `Tu solicitud quedó resuelta ${cambio}.`;
  return `Tu solicitud: ${estadoDe(t).toLowerCase()} ${cambio}. ${t.etapa ? "Te aviso apenas haya novedad." : "Todavía no la he empezado a revisar."}`;
}

/**
 * Registra o completa la solicitud de la conversación. Antes, si hace falta, pide lo que falte: de a una pregunta
 * y como mucho tres; quien insiste o no quiere contestar pasa con lo que haya (preguntar=false).
 */
const pasosDe = (texto: string) => bloques(texto).flatMap((b) => ("pasos" in b ? b.pasos : []));

/** «Ya probó»: sus palabras; si solo confirma («ya hice eso»), los pasos que se le habían dado justo antes. */
function loProbado(mensajes: { role: string; body: string }[]): string {
  const hechos = mensajes.flatMap((m, i) => {
    if (m.role !== "usuario" || !yaProbo(m.body)) return [];
    const dados = confirmaPasos(m.body) ? mensajes.slice(0, i).reverse().map((x) => (x.role === "usuario" ? [] : pasosDe(x.body))).find((p) => p.length) : undefined;
    return [dados ? `${dados.join(" ")} (dijo «${enUnaLinea(m.body)}»)` : `«${enUnaLinea(m.body)}»`];
  });
  return hechos.length ? hechos.join(" · ") : NO_DIJO;
}

const NO_DIJO = "No lo dijo";
/** La frase del cliente que habla de eso, tal cual. Nunca se deduce ni se resume. */
const suya = (dicho: string[], re: RegExp) => {
  const frase = dicho.find((d) => re.test(normalizar(d)));
  return frase ? `«${frase}»` : NO_DIJO;
};

async function escalar(user: User, chatId: string, porque: string, contexto: Contexto, { preguntar = true } = {}): Promise<Salida> {
  // Desde la última solicitud cerrada: lo ya resuelto no se arrastra. Lo guardado ya viene redactado.
  const desde = `created_at > coalesce((select max(resolved_at) from support_tickets where chat_id=$1), '-infinity')`;
  const todos = await sql<{ role: Turno["role"]; body: string; recogida: string | null }>(
    `select role, body, recogida from support_messages where chat_id=$1 and ${desde} order by created_at`,
    [chatId],
  );
  const mensajes = todos.slice(todos.findLastIndex((m) => m.role === "ayuda" && esDespedida(m.body)) + 1);
  const dicho = mensajes.filter((m) => m.role === "usuario").map((m) => enUnaLinea(m.body));
  const conto = dicho.some(cuentaAlgo);
  const [abierta] = await sql(`select 1 from support_tickets where chat_id=$1 and ${ADMITE}`, [chatId]);

  if (preguntar && !abierta) {
    const hechas = mensajes.filter((m) => m.recogida !== null || m.body === PEDIR_DETALLE).map((m) => m.body);
    const recogida = JSON.stringify({ porque });
    if (!conto) {
      if (!hechas.includes(PEDIR_DETALLE)) return { texto: PEDIR_DETALLE };
    } else if (hechas.length < MAX_PREGUNTAS) {
      const conIA = iaActiva() && (await hayCupoIA(user, chatId)) ? await preguntarDato(mensajes.slice(-12)) : null;
      const pregunta = conIA !== null && !afirmaHecho(conIA) ? conIA : preguntaFija(dicho, hechas);
      if (pregunta) return { texto: mensajes.some((m) => m.recogida !== null) ? pregunta : `${ANTES_DE_PASARLO}${pregunta}`, recogida };
    }
  }

  const tecnico = abierta ? undefined : cabecera(contexto); // lo arma el servidor: no pasa por el ocultado de datos
  const lineas = [
    `Motivo: ${porque}`,
    !conto && SIN_DETALLE,
    ...dicho.map((d) => `Dijo: ${d}`),
    `Ya probó: ${loProbado(mensajes)}`,
    `Qué pulsó: ${suya(dicho, /\b(puls\w*|presion\w*|toqu\w*|toco|le (doy|di)|clic\w*|boton)\b/)}`,
    `Mensaje de error: ${suya(dicho, /\berror\b|\b(dice|(sale|aparece) un (mensaje|aviso|cartel))\b/)}`,
  ]
    // En una solicitud que ya existe no se añaden renglones vacíos.
    .filter((l) => !(abierta && typeof l === "string" && l.endsWith(NO_DIJO)));
  try {
    const hecha = await createTicket(user, { chatId, categoria: "otro", resumen: recortar(lineas.filter(Boolean).join("\n")), tecnico });
    const comoSeguir = hecha.existente ? "" : await alternativa(user, dicho.join(" "));
    if (!comoSeguir) return { texto: hecha.texto };
    // No cambia estado ni prioridad: solo queda anotada.
    await sql("update support_tickets set summary = summary || $2 where id=$1", [hecha.id, `\n+ Alternativa dada: ${comoSeguir}`]);
    return { texto: `${comoSeguir}\n${hecha.texto}` };
  } catch (err) {
    if (err instanceof UserError) return { texto: err.message };
    throw err;
  }
}

/** En el historial queda esto y no la respuesta: el correo y su estado nunca llegan a la IA. */
export const MARCA_MI_CORREO = "Se respondió sobre el correo de recuperación de la cuenta.";

/** Estado del correo de QUIEN TIENE LA SESIÓN (nunca de lo escrito en el chat), armado con código. */
async function respuestaMiCorreo(user: User, texto: string): Promise<string> {
  if (!correoActivo()) {
    return `La recuperación por correo no está activa en este momento, así que no se envían códigos. El odontólogo puede usar su código de recuperación y la asistente pedirle una contraseña nueva. Ayuda: ${CONTACTO}.`;
  }
  const { correo, pendiente } = await correoDe(user.id);
  const pasos = `Si el código no llega:\n1. Mira en no deseado y busca ${REMITENTE_CORREO}.\n2. Usa solo el último, que vence en ${MINUTOS} minutos (pedir otro anula el anterior).\n3. Ten en cuenta que hay un máximo de ${MAX_POR_CORREO} pedidos al día.`;
  let respuesta: string;
  if (pendiente) {
    respuesta = `Tienes un correo pendiente de confirmar: ${pistaCorreo(pendiente)}; hasta entonces no sirve para recuperar la cuenta. Escribe en Ajustes → Mi cuenta el código que enviamos (si esa no es tu dirección, pide otro con la correcta).`;
    if (correo) respuesta += ` Mientras tanto sigue valiendo ${pistaCorreo(correo)}.`;
  } else if (correo) {
    respuesta = `Tu correo de recuperación está confirmado: ${pistaCorreo(correo)}. Si estás usando otro correo, ese es el motivo.`;
  } else {
    respuesta = "No tienes ningún correo registrado, por eso no te llega el código. Ve a Ajustes → Mi cuenta, escribe tu correo y tu contraseña actual, y confirma con el código que te llegará (si pediste uno y venció, pide otro).";
  }
  if (correo || pendiente) respuesta += `\n\n${pasos}`;
  if (/\b(asistente|otro|otra|usuario|odont[oó]logo|doctora?)\b/i.test(texto)) respuesta += "\n\nSolo puedo informarte sobre tu propia cuenta.";
  return respuesta;
}

/**
 * ¿Empieza aquí una consulta nueva en una conversación que ya tenía mensajes? Se mira antes de guardar el mensaje.
 * Con una solicitud sin cerrar, solo al volver a abrir tras una pausa. La pantalla pone el saludo: no se guarda ni va a la IA.
 */
async function consultaNueva(user: User, chatId: string, texto = "", alAbrir = false): Promise<boolean> {
  const [f] = await sql<{ pausa: boolean | null; otro: boolean | null; cerrada: boolean | null; abierta: boolean; anterior: string | null; ultima: string | null }>(
    `select max(created_at) < now() - interval '30 minutes' as pausa,
       max(created_at) < $3::timestamptz as otro,
       (select max(resolved_at) from support_tickets where chat_id=$1) >= max(created_at) filter (where role='usuario') as cerrada,
       exists(select 1 from support_tickets where user_id=$2 and ${SIN_CERRAR}) as abierta,
       (select body from support_messages where chat_id=$1 and role='usuario' order by created_at desc limit 1) as anterior,
       (select body from support_messages where chat_id=$1 and role<>'usuario' order by created_at desc limit 1) as ultima
     from support_messages where chat_id=$1`,
    [chatId, user.id, user.ingreso ? new Date(user.ingreso).toISOString() : null],
  );
  // Tras la despedida la conversación quedó terminada: lo siguiente empieza de nuevo, con el historial a la vista.
  if (f.ultima && esDespedida(f.ultima) && !soloAgradece(texto)) return true;
  if (f.pausa === null) return false; // vacía: ya está la bienvenida
  if (f.abierta) return alAbrir && (f.pausa || Boolean(f.otro));
  return f.pausa || Boolean(f.otro) || (Boolean(f.cerrada) && !soloAgradece(texto)) || (esSaludo(texto) && !esSaludo(f.anterior ?? ""));
}

/** Lo dicho en la consulta en curso: desde la última solicitud cerrada y sin pausas de más de 30 minutos. */
async function deLaConsulta(chatId: string): Promise<{ role: string; body: string }[]> {
  const filas = await sql<{ role: string; body: string; seguido: boolean }>(
    `select role, body, created_at - lag(created_at) over (order by created_at) <= interval '30 minutes' as seguido from support_messages
     where chat_id=$1 and created_at > coalesce((select max(resolved_at) from support_tickets where chat_id=$1), '-infinity')
       and exists (select 1 from support_messages u where u.chat_id=$1 and u.created_at > now() - interval '30 minutes')
     order by created_at`,
    [chatId],
  );
  return filas.slice(Math.max(0, filas.findLastIndex((f) => f.seguido !== true), filas.findLastIndex((f) => f.role === "ayuda" && esDespedida(f.body)) + 1));
}

/** Lo mismo al abrir el panel con historial, solo sobre una conversación propia. */
export async function nuevaAlAbrir(user: User, chatId: string): Promise<boolean> {
  return (await esChatPropio(user, chatId)) && consultaNueva(user, chatId, "", true);
}

/** La solicitud sin cerrar más reciente, para nombrarla al saludar. Solo se lee. */
export async function solicitudAbierta(user: User): Promise<string | null> {
  const [t] = await sql<{ numero: string }>(`select numero from support_tickets where user_id=$1 and ${SIN_CERRAR} order by created_at desc limit 1`, [user.id]);
  return t?.numero ?? null;
}

/** Pregunta concreta, datos a medio recoger, mensaje de soporte o «ya lo vi» con solicitud: manda el camino de siempre. */
async function esperaRespuesta(chatId: string, texto: string, ultima: string, anterior?: { recogida: string | null; ticket_id: string | null }): Promise<boolean> {
  // A «¿Lo paso a soporte?» un cierre ya contesta que no: se despide.
  if (anterior?.recogida || anterior?.ticket_id || ultima === PEDIR_DETALLE || (!ultima.endsWith(OFRECER) && preguntaPendiente(ultima))) return true;
  return yaLoTiene(texto) && (await sql(`select 1 from support_tickets where chat_id=$1 and ${SIN_CERRAR}`, [chatId])).length > 0;
}

/** ¿Está contando que algo le falla? */
const esReporte = (texto: string) =>
  reportaFalla(texto) || hablaDeFalla(texto) || /\btengo (un |una )?(problema|error|falla)|\bno (me |nos )?(deja|permite|funciona|carga|abre|guarda)\b/.test(normalizar(texto));

const PANTALLAS_DICHAS: [RegExp, string[]][] = [
  [/\b(gastos?|compras)\b/, ["Gastos y compras"]],
  [/\b(cobr\w*|caja|pagos?)\b/, ["Caja", "Nuevo cobro"]],
  [/\b(agenda|citas?)\b/, ["Agenda", "Cita", "Tu mañana"]],
  [/\b(pacientes?|ficha|historia|odontograma|periodontograma)\b/, ["Pacientes", "Ficha de paciente", "Nuevo paciente", "Importar pacientes"]],
  [/\bpapeleo\b/, ["Papeleo"]],
  [/\breportes?\b/, ["Reportes"]],
  [/\bremision\w*/, ["Remisiones"]],
  [/\busuarios?\b/, ["Usuarios"]],
  [/\bajustes\b/, ["Ajustes"]],
];

/** La falla registrada de la pantalla que nombra (o en la que está), en una frase. "" si no hay. */
async function notaDeFalla(user: User, texto: string, pantalla?: string): Promise<string> {
  const q = normalizar(texto);
  const nombradas = PANTALLAS_DICHAS.find(([r]) => r.test(q))?.[1] ?? (pantalla ? [pantalla] : []);
  if (!nombradas.length) return "";
  const r = (await registroReciente(user).catch(() => [])).find((x) => x.pantalla && nombradas.includes(x.pantalla));
  return r ? `Tengo una falla registrada en ${r.nombre}. ${lineaDe(r).slice(r.nombre.length + 2).replace(/^falló/, "Falló")}` : "";
}

export async function sendMessage(
  user: User, chatId: string | null, text: string, contexto: Contexto = {},
  yaSaludado = false, // la pantalla acaba de saludar
): Promise<{ chatId: string; respuesta: string; nueva?: boolean; conSaludo?: true }> {
  const body = redact(String(text ?? "").trim());
  if (body.length < 1 || body.length > 1000) throw new UserError("Escribe una pregunta de 1 a 1000 caracteres.");
  if (chatId !== null && !(await esChatPropio(user, chatId))) throw new UserError("Esa conversación no existe.");

  const [{ n }] = await sql<{ n: number }>(
    `select count(*)::int as n from support_messages m join support_chats c on c.id = m.chat_id
     where c.user_id=$1 and c.clinic_id=$2 and m.role='usuario' and m.created_at > now() - interval '${VENTANA_MINUTOS} minutes'`,
    [user.id, user.clinicId],
  );
  if (n >= MAX_MENSAJES_USUARIO) throw new UserError("Espera un momento antes de seguir.");

  await borrarAntiguos();
  const id = chatId ?? newId("sop");
  if (chatId === null) await sql("insert into support_chats (id, clinic_id, user_id) values ($1,$2,$3)", [id, user.clinicId, user.id]);
  const [anterior] = await sql<{ body: string; recogida: string | null; ticket_id: string | null }>(
    "select body, recogida, ticket_id from support_messages where chat_id=$1 and role <> 'usuario' and aviso is null order by created_at desc, (role='equipo') desc limit 1",
    [id],
  );
  const nueva = chatId !== null && (await consultaNueva(user, id, body));
  const previos = await deLaConsulta(id);
  // Un «hola» y su respuesta van con aviso=0: no cuentan como lo último dicho, así que lo pendiente sigue pendiente.
  const hola = soloSaluda(body);
  const [dicha] = await sql<{ body: string }>(
    "select body from support_messages where chat_id=$1 and role <> 'usuario' and created_at > now() - interval '30 minutes' order by created_at desc limit 1",
    [id],
  );
  await sql("insert into support_messages (id, chat_id, role, body, aviso) values ($1,$2,'usuario',$3,$4)", [newId("sm"), id, body, hola ? 0 : null]);
  const saludado = yaSaludado || chatId === null; // en una conversación nueva está a la vista la bienvenida
  const nombre = shortName(user.fullName).slice(0, 40);
  // Saluda y además cuenta algo: saludo corto delante. No se guarda: las respuestas guardadas se reconocen por cómo empiezan.
  const corto = !hola && !saludado && esSaludo(body) ? `${saludoHora(new Date())}${nombre ? `, ${nombre}` : ""}.\n` : "";
  const tipoEstado = preguntaEstado(body);
  // Cuenta un problema de una pantalla con fallas registradas: se le dice. Solo la primera vez, y no se guarda.
  const nota = !tipoEstado && esReporte(body) && !previos.some((m) => m.role === "usuario" && esReporte(m.body)) ? await notaDeFalla(user, body, contexto.pantalla) : "";
  const contestar = async (respuesta: string, guardar = respuesta, recogida: string | null = null) => {
    await sql("insert into support_messages (id, chat_id, role, body, recogida) values ($1,$2,'ayuda',$3,$4)", [newId("sm"), id, guardar, recogida]);
    // Las preguntas de cierre ya van con el nombre y llevan botones según cómo empiezan.
    const saluda = corto && !esPreguntaDeCierre(respuesta) && !esPreguntaDeAlgoMas(respuesta) && !esDespedida(respuesta);
    // «Sigue igual» justo después de cerrar es la misma consulta.
    return { chatId: id, respuesta: (saluda ? corto : "") + (nota ? `${nota}\n` : "") + respuesta, ...(saluda ? { conSaludo: true as const } : {}), ...(nueva && respuesta !== REABIERTA ? { nueva } : {}) };
  };
  const fija = (x: Fija | string) => (typeof x === "string" ? contestar(x) : contestar(x.ver, x.guardar));
  const pasar = async (porque: string, opciones?: Parameters<typeof escalar>[4]) => {
    const s = await escalar(user, id, porque, contexto, opciones);
    return contestar(s.texto, s.texto, s.recogida ?? null);
  };

  // Solo saluda: respuesta fija, sin IA y sin tocar ninguna solicitud. Si ya se saludó, solo la pregunta.
  if (hola) {
    const solicitud = await solicitudAbierta(user);
    const repetido = saludado || Boolean(dicha?.body.endsWith(preguntaSaludo(solicitud)));
    const respuesta = repetido ? preguntaSaludo(solicitud) : saludoCordial(nombre, new Date(), solicitud);
    await sql("insert into support_messages (id, chat_id, role, body, aviso) values ($1,$2,'ayuda',$3,0)", [newId("sm"), id, repetido ? respuesta : saludoCordial("", new Date(), solicitud)]);
    return { chatId: id, respuesta, conSaludo: true, ...(nueva ? { nueva } : {}) };
  }
  // Tras «¿Seguimos con eso o necesitas otra cosa?», un «sí» no contesta lo que hubiera pendiente de antes (p. ej. «¿Cierro tu solicitud?»).
  if ((yaSaludado || dicha?.body.endsWith(SEGUIMOS)) && (await solicitudAbierta(user))) {
    if (/^(si|claro|dale|seguimos|sigamos)( (si|seguimos|sigamos|con eso|por favor))*$/.test(normalizar(body))) return contestar(SEGUIMOS_CUENTA);
    if (/^(otra cosa|necesito otra cosa|es otra cosa)$/.test(normalizar(body))) return contestar(CUENTAME);
  }

  // Respuestas que no pasan por la IA.
  if (ofreceImagen(body)) return contestar(SIN_IMAGENES, SIN_IMAGENES, anterior?.recogida ?? null);
  if (pideDatoAjeno(body)) return contestar(SIN_DATOS_AJENOS, SIN_DATOS_AJENOS, anterior?.recogida ?? null);
  // «¿Algún problema recientemente?», «¿está caído?»: responde el registro de fallas, sin IA ni gastar consulta.
  if (tipoEstado) {
    const t = await estadoParaChat(user, id, tipoEstado);
    return contestar(t, t, anterior?.recogida ?? null);
  }
  if (preguntaVersion(body)) return contestar(textoVersion(), textoVersion(), anterior?.recogida ?? null);
  if (preguntaTasa(body, previos.filter((m) => m.role === "usuario").map((m) => m.body).join(" "))) return contestar(await textoTasa(user), await textoTasa(user), anterior?.recogida ?? null);
  const estado = preguntaCaso(body) ? await comoVa(user, id) : null;
  if (estado) return contestar(estado, estado, anterior?.recogida ?? null);

  // «¿Es sobre la solicitud o es otra cosa?»: si es del caso se anota; si no, se atiende lo que había escrito.
  let consulta = body;
  let aparte = false;
  if (anterior?.body.startsWith(DUDA_CASO)) {
    const [, previo] = await sql<{ body: string }>("select body from support_messages where chat_id=$1 and role='usuario' and aviso is null order by created_at desc limit 2", [id]);
    const sobre = esSobreElCaso(body);
    if (sobre === false && previo) {
      aparte = true;
      consulta = previo.body;
    } else if (sobre && previo) {
      const dicha = await transaction(async (q) => {
        const [s] = await q<Solicitud>(`select id, numero, summary, status from support_tickets where chat_id=$1 and user_id=$2 and ${SIN_CERRAR} order by created_at desc limit 1 for update`, [id, user.id]);
        if (!s) return null;
        const lineas = [previo.body, esSi(body) ? "" : body].filter(Boolean).map((l) => `Respuesta: ${enUnaLinea(l)}`).join("\n");
        await devolver(q, user, s, lineas, { rechazada: s.status === "en_curso" });
        return avisoTicket(s.numero, true);
      });
      if (dicha) return contestar(dicha);
    } else aparte = true; // escribió otra cosa: se atiende sin tocar la solicitud
  }

  // Cierre por el cliente: preguntas con botones y textos fijos.
  const ultima = anterior?.body ?? "";
  const dicho = diceResuelto(body) || (yaNoHaceFalta(body) && !/olvidalo|ya no (hace|es)/.test(normalizar(body)));
  if (!aparte) {
    if (esPreguntaDeCierre(ultima)) {
      const confirmada = await confirmarCierre(user, id, body);
      if (confirmada) return fija(confirmada);
    } else if (esPreguntaDeAlgoMas(ultima)) {
      if (nadaMas(body)) return fija(adios(user, false));
      if (esSi(body) || /^(si )?(otra cosa|otra pregunta|otra duda)$|^si otra/.test(normalizar(body))) return contestar(CUENTAME);
    }
    if (dicho && !esDespedida(ultima)) return fija(await resuelto(user, id, body));
    if (esDespedida(ultima) && soloCortesia(body)) return contestar(CON_GUSTO);
    // Cierre natural («no ninguno gracias», «eso es todo»): despedida, salvo que algo esperara respuesta.
    if (esCierreNatural(body) && !(await esperaRespuesta(id, body, dicha?.body ?? "", anterior))) {
      const n = Math.floor(Math.random() * 4);
      return fija(nombrando(user, (quien) => despedidaVariada(quien, saludoHora(new Date()), n)));
    }
  }

  // No se repite: segundo «ya probé», o la misma falla contada otra vez, pasan a soporte sin más pasos ni preguntas.
  const probo = yaProbo(body);
  const [sinResolver] = await sql(`select 1 from support_tickets where chat_id=$1 and ${SIN_CERRAR}`, [id]);
  if (!sinResolver) {
    if (previos.some((m) => m.role === "usuario" && mismaFalla(m.body, body))) return pasar("repite la misma falla.", { preguntar: false });
    if (probo && previos.some((m) => m.role === "usuario" && yaProbo(m.body))) return pasar("dice que probó los pasos y sigue igual.", { preguntar: false });
  }
  if (anterior?.recogida) {
    if (yaNoHaceFalta(body) || /\bolvidalo\b/.test(normalizar(body))) return contestar(OLVIDADO);
    const { porque } = JSON.parse(anterior.recogida) as { porque: string };
    return pasar(porque, { preguntar: !(noQuiere(body) || pidePersona(body)) });
  }
  // Se le pidió el detalle y no quiere darlo: se registra igual, sin dejar que la IA lo prometa sin hacerlo.
  if (anterior?.body === PEDIR_DETALLE && noQuiere(body)) return pasar("pidió soporte.", { preguntar: false });
  if (!aparte) {
    const seguida =
      anterior?.body === CIERRO_O_SIGO
        ? await cerrarOSeguir(user, id, body)
        : (/\b(olvidalo|ya no (hace falta|es necesario))\b/.test(normalizar(body)) && (await preguntarCierreSuave(user, id, body))) ||
          (await seguirSolicitud(user, id, body, ultima, anterior?.ticket_id ?? null));
    if (seguida) return fija(seguida);
  }
  if (anterior?.body.endsWith(OFRECER) && esSi(body)) return pasar("aceptó pasarlo a soporte avanzado.", { preguntar: false });
  if (preguntaMiCorreo(consulta)) return contestar(await respuestaMiCorreo(user, consulta), MARCA_MI_CORREO);
  if (preguntaPrecio(consulta, true)) return contestar(PRECIOS);
  if (preguntaRespaldo(consulta)) return contestar(COPIAS);
  if (preguntaSiEsPersona(consulta)) return contestar(SOY_IA);
  if (pidePersona(consulta)) return pasar("pidió soporte.");
  // «Sí, ya lo vi, gracias»: ya lo tiene. Lo lleva el código; con solicitud abierta se pregunta si se cierra.
  if (!soloCortesia(consulta) && yaLoTiene(consulta)) return esDespedida(ultima) ? contestar(CON_GUSTO) : fija(await resuelto(user, id, consulta));
  // Un «gracias» u «ok» no dice que se resolvió: no se cierra nada, se pregunta.
  if (soloCortesia(consulta)) return fija(nombrando(user, conGustoAlgoMas));
  // Con pasos ya dados, al primer «ya probé» la IA puede dar UNO distinto. Sin IA (o sin pasos), a soporte.
  const dados = previos.filter((m) => m.role !== "usuario").flatMap((m) => pasosDe(m.body));
  if (anterior && probo && !sinResolver && !(dados.length && iaActiva())) return pasar("dice que probó los pasos y sigue igual.");

  // Con la solicitud en manos de soporte: lo que sea del caso se suma a ella.
  const [enEspera] = await sql<{ summary: string }>("select summary from support_tickets where chat_id=$1 and status='abierto' order by created_at limit 1", [id]);
  if (enEspera && !aparte) {
    // Se registró sin detalle, o se acaba de reabrir: lo primero que cuente va a esa solicitud.
    const faltaDetalle = enEspera.summary.includes(SIN_DETALLE) && !enEspera.summary.includes("\n+ Detalle: ");
    if (probo) {
      // Con la solicitud ya en manos de soporte no se le dan más pasos: se anota lo que hizo.
      const probado = diceQueProbo(body);
      const { texto } = await createTicket(user, { chatId: id, categoria: "otro", resumen: probado ? `Ya probó: «${enUnaLinea(body)}»` : `Detalle: ${enUnaLinea(body)}` });
      return contestar(probado ? ANOTADO_PROBADO : texto);
    }
    if (((faltaDetalle || anterior?.body === REABIERTA || anterior?.body === QUE_FALTA || anterior?.body === SEGUIMOS_CUENTA) && cuentaAlgo(body) && !otraConsulta(body)) || anadeAlCaso(body)) {
      return contestar((await createTicket(user, { chatId: id, categoria: "otro", resumen: `Detalle: ${enUnaLinea(body)}` })).texto);
    }
    if (hablaDeFalla(body)) return contestar(DUDA_CASO);
  }

  const historial = (
    await sql<Turno>("select role, body from support_messages where chat_id=$1 and aviso is null order by created_at desc limit 10", [id])
  ).reverse();
  if (consulta !== body) historial.push({ role: "usuario", body: consulta });
  const usaIA = iaActiva() && (await hayCupoIA(user, id));
  const registro = usaIA ? (await registroReciente(user).catch(() => [])).slice(0, 3).map(lineaDe) : [];
  const ia = usaIA ? await preguntarIA(historial, { dados, yaProbo: probo, rol: user.role, registro }) : null;
  // Si aun así afirma cómo está o estuvo la plataforma, esa frase no sale; si no queda nada, contesta el registro.
  if (ia) {
    const limpio = sinAfirmarEstado(ia.respuesta);
    if (limpio !== ia.respuesta) {
      if (limpio.length < 40 && !pasosDe(limpio).length) {
        const t = await estadoParaChat(user, id, "como");
        return contestar(t, t, anterior?.recogida ?? null);
      }
      ia.respuesta = limpio;
    }
  }
  // La IA solo clasifica: si entiende que ya se resolvió (y lo escrito no lo desmiente), sigue el código.
  if (ia?.resuelto && hablaDeArreglo(body) && !/[¿?]|\b(no|pero|sigue|sigo|todavia|aun|tampoco|creo|parece)\b/.test(normalizar(body))) return fija(await resuelto(user, id, body));
  // Con un problema entre manos no se vuelven a dar los pasos de antes (salvo que pida repetirlos).
  const conProblema = probo || reportaFalla(body) || previos.some((m) => m.role === "usuario" && (reportaFalla(m.body) || yaProbo(m.body)));
  const repetido = (texto: string) => conProblema && !/\b(repit\w*|no (lo )?entendi)\b/.test(normalizar(body)) && pasosDe(texto).some((p) => repitePaso(p, dados));
  const sinOtro = () => pasar("no queda otro paso distinto que darle.", { preguntar: false });

  // Sin IA (apagada, sin clave, tope agotado o caída): la guía local, con la oferta de escalar.
  if (ia === null) {
    const guia = buscarRespuesta(consulta, guiaDe(user.role)).respuesta;
    if (probo) return pasar("dice que probó los pasos y sigue igual.");
    return repetido(guia) ? sinOtro() : contestar(`${guia}\n\n${OFRECER}`);
  }
  // Al escalar sale un solo mensaje, el de la solicitud (o la pregunta que falta). Decide el campo «escalar»; y si el
  // texto lo diera por hecho sin marcarlo, se hace igual: la IA nunca promete sin que el código registre.
  if (ia.escalar || afirmaHecho(ia.respuesta)) return pasar("la asistente no lo pudo resolver.", { preguntar: !probo });
  if (repetido(ia.respuesta)) return sinOtro();
  // Una cifra de tasa escrita por la IA no sale: la pone el código.
  if (/\b(tasa|bcv|dolar|bs)\b/.test(normalizar(ia.respuesta)) && /\d{2,}[.,]\d{2,}/.test(ia.respuesta)) return contestar(await textoTasa(user));
  // Red de seguridad: agradece o confirma y la IA solo suelta una frase (sin pregunta, pasos ni pantalla): va el texto fijo.
  if (agradeceOConfirma(consulta) && ia.respuesta.length <= 160 && !/[¿?«]/.test(ia.respuesta) && !pasosDe(ia.respuesta).length) return fija(await resuelto(user, id, consulta));
  if (!probo || !dados.length) return contestar(taparSalida(ia.respuesta));
  // Tras «ya probé»: se reconoce, y como mucho UN paso distinto y la pregunta.
  const [paso] = pasosDe(ia.respuesta);
  if (!paso) return sinOtro();
  const pregunta = bloques(ia.respuesta).map((b) => ("texto" in b ? b.texto : "")).filter((t) => t.endsWith("?")).at(-1);
  return contestar(taparSalida([POR_PROBAR, `1. ${paso}`, pregunta ?? PREGUNTA_RESUELTO].join("\n")));
}

export type MensajeChat = { id: string; de: "usuario" | "ayuda" | "equipo"; texto: string };

const PROPIAS = "support_messages m join support_chats c on c.id = m.chat_id where c.user_id=$1 and c.clinic_id=$2 and m.role='equipo'";

async function sinLeer(user: User): Promise<number> {
  return (await sql<{ n: number }>(`select count(*)::int as n from ${PROPIAS} and m.read_at is null`, [user.id, user.clinicId]))[0].n;
}

/** Lo que la app consulta sola: la solicitud en curso y la conversación propia donde hay algo que leer. */
export async function respuestasDelEquipo(user: User): Promise<{ sinLeer: number; chatId: string | null; mensajes: MensajeChat[]; caso: Caso | null }> {
  // La abierta; si no hay, la que se cerró en las últimas 24 horas.
  const [t] = await sql<Fila & { chat_id: string | null }>(
    `select ${FILA}, chat_id from support_tickets where user_id=$1 and clinic_id=$2 and (status <> 'resuelto' or resolved_at > now() - interval '24 hours')
     order by (status <> 'resuelto') desc, created_at desc limit 1`,
    [user.id, user.clinicId],
  );
  const caso = t ? casoDe(t) : null;
  const [ultima] = await sql<{ chat_id: string }>(`select m.chat_id from ${PROPIAS} order by (m.read_at is null) desc, m.created_at desc limit 1`, [user.id, user.clinicId]);
  const pendientes = await sinLeer(user);
  const chatId = (pendientes ? ultima?.chat_id : (t?.chat_id ?? ultima?.chat_id)) ?? null;
  if (!chatId) return { sinLeer: 0, chatId: null, mensajes: [], caso };
  const filas = await sql<{ id: string; role: MensajeChat["de"]; body: string }>(
    "select id, role, body from support_messages where chat_id=$1 order by created_at desc limit 30",
    [chatId],
  );
  return {
    sinLeer: pendientes,
    chatId,
    mensajes: filas.reverse().map((m) => ({ id: m.id, de: m.role, texto: m.body })),
    caso,
  };
}

export async function marcarLeidas(user: User, chatId: string): Promise<number> {
  await sql(
    `update support_messages set read_at=now() where role='equipo' and read_at is null and chat_id in
     (select id from support_chats where id=$1 and user_id=$2 and clinic_id=$3)`,
    [chatId, user.id, user.clinicId],
  );
  return sinLeer(user);
}

export async function createTicket(
  user: User,
  input: { chatId?: string | null; categoria: string; resumen: string; tecnico?: string },
): Promise<{ id: string; numero: string; chatId: string | null; existente: boolean; texto: string }> {
  if (!(CATEGORIAS as readonly string[]).includes(input.categoria)) throw new UserError("Elige una categoría válida.");
  const contado = redact(String(input.resumen ?? "").trim());
  if (contado.length < 5 || contado.length > MAX_RESUMEN_TOTAL) throw new UserError(`El resumen debe tener entre 5 y ${MAX_RESUMEN_TOTAL} caracteres.`);
  const resumen = input.tecnico ? `${input.tecnico}\n${contado}` : contado;
  const chatId = input.chatId ?? null;
  if (chatId !== null && !(await esChatPropio(user, chatId))) throw new UserError("Esa conversación no existe.");

  const hecho = await transaction(async (q) => {
    // Cerrojo por usuario: un doble toque espera aquí y encuentra la solicitud que acaba de crearse.
    await q("select id from users where id=$1 for no key update", [user.id]);
    // Una sola solicitud sin cerrar por conversación (sin conversación aún: el mismo texto repetido enseguida).
    const [abierta] = await q<{ id: string; numero: string; chat_id: string | null; summary: string }>(
      `select id, numero, chat_id, summary from support_tickets where user_id=$1 and clinic_id=$2 and ${ADMITE}
       and (chat_id = $3 or ($3::text is null and summary = $4 and created_at > now() - interval '2 minutes'))
       order by created_at limit 1`,
      [user.id, user.clinicId, chatId, resumen],
    );
    if (abierta) {
      await q(`update support_tickets set ${VUELVE}, summary=$2, status='abierto' where id=$1`, [abierta.id, sumar(abierta.summary, resumen)]);
      await audit(q, user, "soporte.ticket_agregado", "support_ticket", abierta.id);
      return { id: abierta.id, numero: abierta.numero, chatId: abierta.chat_id, existente: true };
    }

    const [{ n }] = await q<{ n: number }>(
      `select count(*)::int as n from support_tickets where user_id=$1 and clinic_id=$2 and ${SIN_CERRAR} and falla is null`, // las del autodiagnóstico no le gastan el cupo
      [user.id, user.clinicId],
    );
    if (n >= MAX_TICKETS_ABIERTOS) throw new UserError("Ya tienes 5 solicitudes abiertas. Espera a que se resuelvan.");

    // Si no había conversación se crea una, para que lo siguiente se sume a esta solicitud.
    const chat = chatId ?? newId("sop");
    if (chatId === null) await q("insert into support_chats (id, clinic_id, user_id) values ($1,$2,$3)", [chat, user.clinicId, user.id]);
    const id = newId("tkt");
    const [{ numero }] = await q<{ numero: string }>(
      "insert into support_tickets (id, chat_id, clinic_id, user_id, category, summary) values ($1,$2,$3,$4,$5,$6) returning numero",
      [id, chat, user.clinicId, user.id, input.categoria, resumen],
    );
    await audit(q, user, "soporte.ticket", "support_ticket", id, input.categoria);
    return { id, numero, chatId: chat, existente: false };
  });

  return { ...hecho, texto: avisoTicket(hecho.numero, hecho.existente) };
}
