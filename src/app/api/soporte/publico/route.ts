import { UserError } from "@/lib/core";
import { anotarFalla, codigoDe } from "@/lib/fallas";
import { diagnosticoPublico } from "@/lib/support/diagnostico";
import { error, leerJson, respuestaJson } from "@/lib/support/http";
import { ipDeVisitante } from "@/lib/support/ip";
import { consultar, COOKIE_AYUDA, publicoActivo } from "@/lib/support/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Estado general al abrir el chat sin sesión. */
export async function GET(): Promise<Response> {
  if (!publicoActivo()) return error("No encontrado", 404);
  return respuestaJson(await diagnosticoPublico());
}

/** Sin sesión a propósito: límites y alcance en lib/support/public.ts. */
export async function POST(req: Request): Promise<Response> {
  if (!publicoActivo()) return error("No encontrado", 404);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { texto } = body.value;
  if (typeof texto !== "string") return error("Escribe una pregunta.");
  const cookie = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${COOKIE_AYUDA}=([^;]*)`))?.[1] ?? null;
  try {
    const r = await consultar(texto, cookie, ipDeVisitante(req.headers));
    const res = respuestaJson({ respuesta: r.respuesta, agotado: r.agotado, restantes: r.restantes });
    const secure = req.headers.get("x-forwarded-proto") === "https" ? "; Secure" : "";
    res.headers.set("set-cookie", `${COOKIE_AYUDA}=${r.cookie}; Path=/api/soporte/publico; Max-Age=86400; HttpOnly; SameSite=Lax${secure}`);
    return res;
  } catch (err) {
    if (err instanceof UserError) return error(err.message);
    console.error("soporte-publico: fallo interno:", err instanceof Error ? err.name : "desconocido");
    void anotarFalla({ tipo: "soporte", codigo: codigoDe(err), ruta: "/api/soporte/publico" });
    return error("No se pudo responder. Usa la recuperación de acceso o inténtalo más tarde.", 500);
  }
}
