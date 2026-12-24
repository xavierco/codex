import { UserError } from "@/lib/core";
import { createTicket } from "@/lib/support/chat";
import { error, leerJson, respuestaJson } from "@/lib/support/http";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const user = await currentUser();
  if (!user) return error("No autorizado", 401);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { chatId, categoria, resumen } = body.value;
  if (chatId !== undefined && chatId !== null && (typeof chatId !== "string" || !/^[\w-]{1,80}$/.test(chatId))) {
    return error("Conversación no válida.");
  }
  if (typeof categoria !== "string" || typeof resumen !== "string") return error("Faltan datos del ticket.");
  try {
    return respuestaJson(await createTicket(user, { chatId: typeof chatId === "string" ? chatId : null, categoria, resumen }), 201);
  } catch (err) {
    if (err instanceof UserError) return error(err.message);
    throw err;
  }
}
