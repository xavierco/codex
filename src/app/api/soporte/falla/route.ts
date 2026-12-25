import { anotarFalla, rutaDe } from "@/lib/fallas";
import { error, leerJson, respuestaJson } from "@/lib/support/http";
import { apiPermiso } from "@/lib/guardas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** La pantalla de error avisa dónde y con qué código. Nada más: ni mensaje ni lo escrito. */
export async function POST(req: Request): Promise<Response> {
  const user = await apiPermiso("POST /api/soporte/falla");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { ruta, codigo } = body.value;
  // Con número de Next la falla nació en el servidor y ya la anotó onRequestError.
  if (typeof codigo === "string" && /^[A-Za-z]{0,40}Error$/.test(codigo)) {
    const vieja = codigo === "VersionViejaError";
    await anotarFalla({ tipo: vieja ? "version" : "pantalla", codigo, ruta: rutaDe(ruta), clinicId: user.clinicId, userId: user.id });
  }
  return respuestaJson({ ok: true });
}
