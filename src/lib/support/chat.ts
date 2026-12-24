import { audit, newId, UserError, type User } from "@/lib/core";
import { sql } from "@/lib/db";
import { buscarRespuesta } from "./kb";
import { preguntarIA, type Turno } from "./ai";
import { redact } from "./redact";

export const CATEGORIAS = ["uso", "error", "whatsapp", "agenda", "facturacion", "otro"] as const;
export type Categoria = (typeof CATEGORIAS)[number];

const MAX_MENSAJES_USUARIO = 20;
const VENTANA_MINUTOS = 10;
const MAX_TICKETS_ABIERTOS = 5;

/** Solo el dueño (mismo usuario y clínica) puede escribir en un chat. */
async function esChatPropio(user: User, chatId: string): Promise<boolean> {
  const rows = await sql<{ id: string }>("select id from support_chats where id=$1 and user_id=$2 and clinic_id=$3", [chatId, user.id, user.clinicId]);
  return rows.length > 0;
}

/** Borrado oportunista: chats (y sus mensajes, por cascada) de más de 30 días. */
async function borrarAntiguos() {
  await sql("delete from support_chats where created_at < now() - interval '30 days'");
}

export async function sendMessage(user: User, chatId: string | null, text: string): Promise<{ chatId: string; respuesta: string; sugerirPersona: boolean }> {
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
  await sql("insert into support_messages (id, chat_id, role, body) values ($1,$2,'usuario',$3)", [newId("sm"), id, body]);

  const historial = (
    await sql<Turno>("select role, body from support_messages where chat_id=$1 order by created_at desc limit 10", [id])
  ).reverse();
  const ia = await preguntarIA(historial, `Rol: ${user.role}`);

  let respuesta: string;
  let sugerirPersona = false;
  if (ia === null) {
    const r = buscarRespuesta(body);
    respuesta = r.respuesta;
    sugerirPersona = r.confianza === "baja";
  } else {
    respuesta = redact(ia);
  }
  await sql("insert into support_messages (id, chat_id, role, body) values ($1,$2,'ayuda',$3)", [newId("sm"), id, respuesta]);
  return { chatId: id, respuesta, sugerirPersona };
}

export async function createTicket(user: User, input: { chatId?: string | null; categoria: string; resumen: string }): Promise<{ id: string }> {
  if (!(CATEGORIAS as readonly string[]).includes(input.categoria)) throw new UserError("Elige una categoría válida.");
  const resumen = redact(String(input.resumen ?? "").trim());
  if (resumen.length < 5 || resumen.length > 1000) throw new UserError("El resumen debe tener entre 5 y 1000 caracteres.");
  const chatId = input.chatId ?? null;
  if (chatId !== null && !(await esChatPropio(user, chatId))) throw new UserError("Esa conversación no existe.");

  const [{ n }] = await sql<{ n: number }>(
    "select count(*)::int as n from support_tickets where user_id=$1 and clinic_id=$2 and status in ('abierto','en_curso')",
    [user.id, user.clinicId],
  );
  if (n >= MAX_TICKETS_ABIERTOS) throw new UserError("Ya tienes 5 solicitudes abiertas. Espera a que se resuelvan.");

  const id = newId("tkt");
  await sql(
    "insert into support_tickets (id, chat_id, clinic_id, user_id, category, summary) values ($1,$2,$3,$4,$5,$6)",
    [id, chatId, user.clinicId, user.id, input.categoria, resumen],
  );
  await audit(sql, user, "soporte.ticket", "support_ticket", id, input.categoria);
  return { id };
}
