import { diagnosticar } from "@/lib/support/diagnostico";
import { error, leerJson, respuestaJson } from "@/lib/support/http";
import { apiPermiso } from "@/lib/guardas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX = 30, VENTANA_MS = 10 * 60_000;
const usos = new Map<string, number[]>();

/** Revisa la instalación para quien tiene la sesión; si hay una falla la deja reportada (una sola). */
export async function POST(req: Request): Promise<Response> {
  const user = await apiPermiso("POST /api/soporte/diagnostico");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { v, chatId } = body.value;
  const ahora = Date.now();
  const recientes = (usos.get(user.id) ?? []).filter((t) => ahora - t < VENTANA_MS);
  if (recientes.length >= MAX) return error("Espera un momento antes de revisar otra vez.", 429);
  usos.set(user.id, [...recientes, ahora]);
  return respuestaJson(await diagnosticar(user, { v, chatId: typeof chatId === "string" && /^[\w-]{1,80}$/.test(chatId) ? chatId : null }));
}
