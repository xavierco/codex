import { marcarLeidas, nuevaAlAbrir, respuestasDelEquipo, solicitudAbierta } from "@/lib/support/chat";
import { error, leerJson, respuestaJson } from "@/lib/support/http";
import { apiPermiso } from "@/lib/guardas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Respuestas de soporte en las conversaciones de quien tiene la sesión, y de nadie más. */
export async function GET(req: Request): Promise<Response> {
  const user = await apiPermiso("GET /api/soporte/respuestas");
  if (user instanceof Response) return error("No autorizado", user.status);
  // Al abrir el panel con historial: ¿toca saludar otra vez?
  const chat = new URL(req.url).searchParams.get("chat");
  if (chat) {
    const nueva = /^[\w-]{1,80}$/.test(chat) && (await nuevaAlAbrir(user, chat));
    return respuestaJson({ nueva, ...(nueva ? { solicitud: await solicitudAbierta(user) } : {}) });
  }
  return respuestaJson(await respuestasDelEquipo(user));
}

/** Marca como leídas las de una conversación propia. */
export async function POST(req: Request): Promise<Response> {
  const user = await apiPermiso("POST /api/soporte/respuestas");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { chatId } = body.value;
  if (typeof chatId !== "string" || !/^[\w-]{1,80}$/.test(chatId)) return error("Conversación no válida.");
  return respuestaJson({ sinLeer: await marcarLeidas(user, chatId) });
}
