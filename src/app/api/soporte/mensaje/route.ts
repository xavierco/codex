import { UserError } from "@/lib/core";
import { sendMessage } from "@/lib/support/chat";
import { contextoDe } from "@/lib/support/contexto";
import { error, leerJson, respuestaJson } from "@/lib/support/http";
import { apiPermiso } from "@/lib/guardas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const user = await apiPermiso("POST /api/soporte/mensaje");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { chatId, texto, pantalla, codigo, saludado } = body.value;
  if (chatId !== undefined && chatId !== null && (typeof chatId !== "string" || !/^[\w-]{1,80}$/.test(chatId))) {
    return error("Conversación no válida.");
  }
  if (typeof texto !== "string") return error("Escribe una pregunta.");
  try {
    return respuestaJson(await sendMessage(user, typeof chatId === "string" ? chatId : null, texto, contextoDe(pantalla, req.headers.get("user-agent"), codigo), saludado === true));
  } catch (err) {
    if (err instanceof UserError) return error(err.message);
    throw err;
  }
}
