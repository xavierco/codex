import { createHash, timingSafeEqual } from "node:crypto";
import { runTick } from "@/lib/whatsapp/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Compara dos cadenas en tiempo constante: se comparan sus resúmenes SHA-256 (misma longitud siempre). */
function tokenEquals(a: string, b: string): boolean {
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

export async function GET(): Promise<Response> {
  return new Response("Método no permitido", { status: 405, headers: { Allow: "POST" } });
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.WHATSAPP_CRON_SECRET;
  if (!secret) return new Response("No configurado", { status: 503 });

  const header = req.headers.get("authorization") ?? "";
  if (!tokenEquals(header, `Bearer ${secret}`)) return new Response("No autorizado", { status: 401 });

  try {
    return Response.json(await runTick(new Date()));
  } catch {
    return new Response("Error interno", { status: 500 });
  }
}
