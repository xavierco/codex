/** Utilidades comunes de las rutas POST de soporte: origen, tipo, tamaño y JSON. */
export const MAX_CUERPO = 8 * 1024;

export function respuestaJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function error(message: string, status = 400): Response {
  return respuestaJson({ error: message }, status);
}

/** Anti-CSRF: rechaza peticiones de otro sitio (Sec-Fetch-Site o Origin distinto del host). */
export function mismoOrigen(req: Request): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function leerJson(req: Request): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; res: Response }> {
  if (!mismoOrigen(req)) return { ok: false, res: error("Origen no permitido.", 403) };
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return { ok: false, res: error("Se esperaba JSON.") };
  }
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_CUERPO) return { ok: false, res: error("Mensaje demasiado grande.") };
  // Se corta al pasar el tope, sin cargar el resto en memoria (hay una ruta sin sesión).
  const partes: Uint8Array[] = [];
  let total = 0;
  for await (const parte of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    total += parte.byteLength;
    if (total > MAX_CUERPO) return { ok: false, res: error("Mensaje demasiado grande.") };
    partes.push(parte);
  }
  const raw = Buffer.concat(partes);
  let value: unknown;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    return { ok: false, res: error("JSON no válido.") };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, res: error("Cuerpo no válido.") };
  return { ok: true, value: value as Record<string, unknown> };
}
