/**
 * Mesa de soporte: por aquí responde soporte avanzado (herramienta soporte-tickets). Escucha en un socket local del
 * contenedor: no hay puerto ni ruta web, solo llega quien ya puede entrar al contenedor.
 */
import { createHash } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import http from "node:http";
import { newId } from "@/lib/core";
import { type Query, sql, transaction } from "@/lib/db";
import { correoActivo } from "@/lib/mail";
import { canalDe, type TipoAviso } from "./avisos";
import { estadoDe, type Etapa, hora } from "./seguimiento";
import { enLineas } from "./forma";
import { noSeReproduce, PREGUNTA_RESUELTO, TOMADA, tomada } from "./textos";

const ENVIADA_PLANTILLA = "Se le envió «no se reproduce»";
import { correoDe } from "@/lib/email-reset";
import { anotarFalla, codigoDe } from "@/lib/fallas";
import { estadoInstalacion } from "./diagnostico";

export const SOCKET_MESA = "/tmp/citadent-soporte.sock";
export const MAX_RESPUESTA = 2000;
const MAX_AVANCE = 500;
const QUIETO = "20 seconds"; // si el cliente está escribiendo varios seguidos, a soporte se le avisa una sola vez
const ETAPAS_AVANCE = ["causa", "probando", "lista"];

/** En la base se conservan los estados que ya había; para quien responde se llaman así. */
const ESTADO: Record<string, string> = { abierto: "abierto", espera_cliente: "espera_cliente", en_curso: "respondido", resuelto: "cerrado" };

/** Sin caracteres de control ni de dirección: estos textos también se pintan en una terminal. */
export const limpio = (texto: unknown) => String(texto ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "").trim();

class Rechazo extends Error {}

type Solicitud = { id: string; numero: string; chat_id: string | null; clinic_id: string; user_id: string; status: string; summary: string; etapa: Etapa | null; leido: Date | string };
const COLUMNAS = "id, numero, chat_id, clinic_id, user_id, status, summary, etapa, coalesce(leido_at, 'epoch') as leido";

/** Por el n.º que ve el usuario (AAAAMMDD-N) o por el id completo. Deja la fila tomada. */
async function buscar(q: Query, numero: unknown): Promise<Solicitud> {
  const n = String(numero ?? "");
  if (!/^[\w-]{6,60}$/.test(n)) throw new Rechazo("Número de solicitud no válido.");
  const [fila] = await q<Solicitud>(`select ${COLUMNAS} from support_tickets where numero=$1 or id=$1 for update`, [n]);
  if (!fila) throw new Rechazo(`No existe la solicitud n.º ${n}.`);
  return fila;
}

async function listar() {
  const avisos = await sql<{ ticket_id: string; canal: string; ok: boolean; pendiente: boolean; at: Date | string }>(
    `select a.ticket_id, a.canal, a.ok, a.pendiente_hasta is not null as pendiente, a.at from support_avisos a join support_tickets t on t.id = a.ticket_id
     where t.status <> 'resuelto' and a.canal <> 'omitido' order by a.at`,
  );
  const salida = (a: (typeof avisos)[number]) => `${a.canal === "ninguno" ? "sin canal" : a.ok ? a.canal : `${a.canal} ${a.pendiente ? "pendiente" : "falló"}`} ${hora(a.at)}`;
  const filas = await sql<{ id: string; numero: string; category: string; status: string; etapa: Etapa | null; summary: string; fecha: string; pausa: boolean }>(
    `select id, numero, category, status, etapa, summary, status='espera_cliente' and pausa_at is not null as pausa, to_char(created_at at time zone 'America/Caracas','YYYY-MM-DD HH24:MI') as fecha
     from support_tickets where status <> 'resuelto' order by created_at`,
  );
  return {
    solicitudes: filas.map((f) => ({ numero: f.numero, id: f.id, fecha: f.fecha, estado: f.pausa ? "en pausa, esperando al cliente" : ESTADO[f.status], etapa: estadoDe(f), categoria: f.category, consulta: limpio(f.summary),
      avisos: avisos.filter((a) => a.ticket_id === f.id).map(salida),
    })),
  };
}

const abierta = (s: Solicitud) => {
  if (s.status === "resuelto") throw new Rechazo("Esa solicitud está cerrada.");
};

/**
 * Un mensaje de soporte en la conversación de la solicitud (la crea si no la había). avisar: qué aviso por fuera
 * le corresponde; el nuevo reemplaza a lo que quedara pendiente de avisar.
 */
async function anotar(q: Query, s: Solicitud, mensaje: string, { aviso = null as number | null, avisar = null as TipoAviso | null } = {}): Promise<string> {
  let chat = s.chat_id;
  if (!chat) {
    chat = newId("sop");
    await q("insert into support_chats (id, clinic_id, user_id) values ($1,$2,$3)", [chat, s.clinic_id, s.user_id]);
    await q("update support_tickets set chat_id=$2 where id=$1", [s.id, chat]);
  }
  if (avisar) {
    await q("update support_messages set avisar=null where ticket_id=$1 and avisar is not null", [s.id]);
    await q("update support_avisos set pendiente_hasta=null where ticket_id=$1", [s.id]);
  }
  await q("insert into support_messages (id, chat_id, role, body, ticket_id, aviso, avisar) values ($1,$2,'equipo',$3,$4,$5,$6)", [newId("sm"), chat, mensaje, s.id, aviso, avisar]);
  return chat;
}

function textoDe(crudo: unknown, maximo: number): string {
  const texto = enLineas(limpio(crudo)); // si vienen pasos pegados, uno por línea (chat, correo y WhatsApp)
  if (!texto || texto.length > maximo) throw new Rechazo(`El texto debe tener de 1 a ${maximo} caracteres.`);
  return texto;
}

/**
 * Lo que soporte necesita para no escribir a destiempo. Toma la fila de la conversación: mientras dure la
 * transacción el cliente no puede añadir nada (su mensaje la referencia), así que comprobar y enviar es atómico.
 * marca cambia con cualquier mensaje del cliente o de soporte, y con el estado.
 */
async function conversacion(q: Query, s: Solicitud) {
  if (s.chat_id) await q("select 1 from support_chats where id=$1 for update", [s.chat_id]);
  const [{ n }] = await q<{ n: number }>("select count(*)::int as n from support_messages where chat_id=$1 and role in ('usuario','equipo')", [s.chat_id]);
  const nuevos = await q<{ body: string; created_at: Date | string }>(
    // Solo lo de esta solicitud: nada de antes de que se cerrara la anterior de la misma conversación.
    `select body, created_at from support_messages where chat_id=$1 and role='usuario' and created_at > $2
     and created_at > coalesce((select max(resolved_at) from support_tickets where chat_id=$1 and resolved_at < (select created_at from support_tickets where id=$3)), '-infinity')
     order by created_at desc limit 10`,
    [s.chat_id, new Date(s.leido).toISOString(), s.id],
  );
  await q("update support_tickets set leido_at=now() where id=$1", [s.id]);
  return {
    marca: createHash("sha256").update(`${s.id}|${n}|${s.status}`).digest("hex").slice(0, 8),
    nuevos: nuevos.reverse().map((m) => `${hora(m.created_at)} ${limpio(m.body)}`),
  };
}

/**
 * Vista previa, o envío si la marca que se da sigue siendo la de la conversación. null en marca = vista previa.
 */
async function conMarca(numero: unknown, marca: string | null, armar: (s: Solicitud) => Record<string, unknown>, enviar: (q: Query, s: Solicitud) => Promise<Record<string, unknown>>) {
  return transaction(async (q) => {
    const s = await buscar(q, numero);
    if (marca === null) abierta(s);
    const c = await conversacion(q, s);
    const vista = { ...armar(s), ...c, enviado: false };
    if (marca === null) return vista;
    if (marca !== c.marca) return { ...vista, cambio: true };
    abierta(s);
    return { ...vista, ...(await enviar(q, s)), enviado: true };
  });
}

/**
 * «pedir» (preguntas para el cliente) o «responder» (la solución, con la pregunta fija de si le funcionó). El texto
 * sale tal cual, sin pasar por la IA.
 */
async function escribir(accion: "pedir" | "responder", numero: unknown, textoCrudo: unknown, marca: string | null, plantilla?: { nombre: unknown; que: unknown }) {
  // La plantilla propone el texto; si llega uno escrito, es su versión editada.
  let propuesto = textoCrudo;
  if (plantilla) {
    if (plantilla.nombre !== "no-reproduce" || accion !== "responder") throw new Rechazo("Plantilla desconocida: solo «responder … --plantilla no-reproduce».");
    const que = limpio(plantilla.que).replace(/\s+/g, " ");
    if (que.length < 3 || que.length > 80 || /[{}]/.test(que)) throw new Rechazo("Falta --que «lo que comprobaste» (de 3 a 80 caracteres), p. ej. --que \"la tasa del BCV\".");
    if (!limpio(textoCrudo)) propuesto = noSeReproduce(que);
    else if (/\{qu[eé]\}/i.test(String(textoCrudo))) throw new Rechazo("El texto todavía dice {qué}.");
  }
  const texto = textoDe(propuesto, MAX_RESPUESTA);
  // Si soporte ya termina preguntando, no se le añade otra pregunta.
  const mensaje = accion === "pedir" || /\?[\s»"')\]]*$/.test(texto) ? texto : `${texto}\n\n${PREGUNTA_RESUELTO}`;
  const estado = accion === "pedir" ? "espera_cliente" : "en_curso";
  const preguntas = accion === "pedir" ? Math.max(texto.split("?").length, texto.split("¿").length) - 1 : 0;
  return conMarca(
    numero,
    marca,
    (s) => {
      // Una vez dijo que no, no se le repite: vuelve como caso sin resolver.
      if (plantilla && s.summary.includes(ENVIADA_PLANTILLA)) throw new Rechazo("Ya se le envió «no se reproduce» en esta solicitud: escribe una respuesta propia.");
      return ({
      numero: s.numero, estado: ESTADO[s.status], consulta: limpio(s.summary), mensaje,
      ...(preguntas > 1 && { cuidado: `El texto lleva ${preguntas} preguntas: conviene mandar de a una.` }),
      });
    },
    async (q, s) => {
      await anotar(q, s, mensaje, { avisar: accion === "pedir" ? "falta_info" : "respuesta" });
      if (plantilla) await q("update support_tickets set summary = summary || $2 where id=$1", [s.id, `\n+ ${ENVIADA_PLANTILLA}: ${limpio(plantilla.que)}`]);
      await q("update support_tickets set status=$2, pausa_at=null, cierre_preguntado_at=null, etapa=coalesce(etapa, 'en_revision'), etapa_at=now() where id=$1", [s.id, estado]);
      return { estado: ESTADO[estado] };
    },
  );
}

/** Soporte la toma: el cliente ve «En revisión» y que no hace falta esperar, con el canal que de verdad se usará. */
async function tomar(numero: unknown) {
  const { user_id: dueno } = await transaction((q) => buscar(q, numero));
  const canal = await canalDe(dueno);
  const ofrecer = !canal && correoActivo() && !(await correoDe(dueno)).correo;
  return transaction(async (q) => {
    const s = await buscar(q, numero);
    abierta(s);
    // Una vez por turno: repetir «tomar» no repite el mensaje.
    const ya = await q("select 1 from support_messages m join support_tickets t on t.id = m.ticket_id where t.id=$1 and m.aviso=0 and m.body like $2 and m.created_at >= t.turno_at", [s.id, `${TOMADA}%`]);
    if (ya.length === 0) await anotar(q, s, tomada(canal, ofrecer), { aviso: 0 });
    await q("update support_tickets set etapa=coalesce(etapa, 'en_revision'), etapa_at=now() where id=$1", [s.id]);
    return { numero: s.numero, estado: ESTADO[s.status], etapa: estadoDe({ status: "abierto", etapa: s.etapa ?? "en_revision" }) };
  });
}

/** Una novedad breve, sin cambiar de turno; puede mover la etapa. */
async function avance(numero: unknown, textoCrudo: unknown, etapa: unknown, marca: string | null) {
  const mensaje = textoDe(textoCrudo, MAX_AVANCE);
  const temporal = etapa === "temporal";
  if (etapa && !temporal && !ETAPAS_AVANCE.includes(String(etapa))) throw new Rechazo("Etapa no válida.");
  const nueva = (s: Solicitud) => ((!temporal && etapa) || s.etapa || "en_revision") as Etapa;
  return conMarca(
    numero,
    marca,
    (s) => ({ numero: s.numero, estado: ESTADO[s.status], etapa: estadoDe({ status: "abierto", etapa: nueva(s) }), consulta: limpio(s.summary), mensaje }),
    async (q, s) => {
      await anotar(q, s, mensaje, { aviso: 0 });
      if (temporal) await q("update support_tickets set summary = summary || $2 where id=$1", [s.id, `\n+ Alternativa dada: ${mensaje}`]);
      else await q("update support_tickets set etapa=$2, etapa_at=now() where id=$1", [s.id, nueva(s)]);
      return {};
    },
  );
}

async function cerrar(numero: unknown) {
  return transaction(async (q) => {
    const s = await buscar(q, numero);
    if (s.status !== "resuelto") {
      await anotar(q, s, "Tu solicitud quedó resuelta.", { aviso: 0, avisar: "respuesta" });
      await q("update support_tickets set status='resuelto', resolved_at=now() where id=$1", [s.id]);
    }
    return { numero: s.numero, estado: "cerrado" };
  });
}

/** Para el aviso a soporte: solo identificadores y desde cuándo esperan, sin texto del cliente. */
async function esperando() {
  // Sale cuando el cliente lleva un rato sin escribir. Si se le acaba de preguntar si se cierra, se espera su respuesta.
  const filas = await sql<{ id: string; desde: number }>(
    `select t.id, floor(extract(epoch from greatest(t.turno_at, coalesce(t.novedad_at, t.turno_at))))::int as desde from support_tickets t
     where t.status='abierto' and coalesce(t.cierre_preguntado_at, '-infinity') < now() - interval '10 minutes'
       and not exists (select 1 from support_messages m where m.chat_id = t.chat_id and m.role='usuario' and m.created_at > now() - interval '${QUIETO}')
     order by t.turno_at`,
  );
  return { esperando: filas.map((f) => `${f.id}@${f.desde}`) };
}

export async function atender(pedido: { accion?: unknown; numero?: unknown; texto?: unknown; etapa?: unknown; confirmar?: unknown; marca?: unknown; plantilla?: unknown; que?: unknown }): Promise<Record<string, unknown>> {
  try {
    const marca = pedido.confirmar === true ? String(pedido.marca ?? "") : null;
    if (marca === "") throw new Rechazo("Falta la marca de la vista previa: --confirmar <marca>.");
    if (pedido.accion === "estado") return await estadoInstalacion(); // scripts/estado.mjs: solo lee
    if (pedido.accion === "listar") return await listar();
    if (pedido.accion === "pedir" || pedido.accion === "responder") return await escribir(pedido.accion, pedido.numero, pedido.texto, marca, pedido.plantilla ? { nombre: pedido.plantilla, que: pedido.que } : undefined);
    if (pedido.accion === "avance") return await avance(pedido.numero, pedido.texto, pedido.etapa, marca);
    if (pedido.accion === "tomar") return await tomar(pedido.numero);
    if (pedido.accion === "cerrar") return await cerrar(pedido.numero);
    if (pedido.accion === "esperando") return await esperando();
    throw new Rechazo("Acción desconocida.");
  } catch (error) {
    if (error instanceof Rechazo) return { error: error.message };
    console.error("mesa de soporte: fallo", error instanceof Error ? error.name : "");
    void anotarFalla({ tipo: "soporte", codigo: codigoDe(error) });
    return { error: "No se pudo completar." };
  }
}

export function abrirMesa(ruta: string = SOCKET_MESA): http.Server | null {
  if (process.platform === "win32") return null;
  rmSync(ruta, { force: true }); // el de un arranque anterior
  const server = http.createServer((req, res) => {
    let cuerpo = "";
    req.setEncoding("utf8");
    req.on("data", (trozo) => {
      cuerpo += trozo;
      if (cuerpo.length > 20_000) req.destroy();
    });
    req.on("end", async () => {
      let pedido: unknown = null;
      try {
        pedido = JSON.parse(cuerpo);
      } catch {
        // Se responde «Acción desconocida».
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(await atender(pedido && typeof pedido === "object" ? pedido : {})));
    });
  });
  server.on("error", (e) => console.error("mesa de soporte: no se pudo abrir", (e as NodeJS.ErrnoException).code));
  server.listen(ruta, () => chmodSync(ruta, 0o600));
  server.unref();
  return server;
}
