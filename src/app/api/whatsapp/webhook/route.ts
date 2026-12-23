import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { processEvents } from "@/lib/whatsapp/inbound";
import { parseInbound } from "@/lib/whatsapp/parse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 1_048_576;

/** Compara dos cadenas en tiempo constante: se comparan sus resúmenes SHA-256 (misma longitud siempre). */
function tokenEquals(a: string, b: string): boolean {
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

export async function GET(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  const token = params.get("hub.verify_token") ?? "";
  if (params.get("hub.mode") === "subscribe" && expected && tokenEquals(token, expected)) {
    return new Response(params.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response("Prohibido", { status: 403 });
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return new Response("No configurado", { status: 503 });

  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_BODY) return new Response("Cuerpo demasiado grande", { status: 413 });

  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.byteLength > MAX_BODY) return new Response("Cuerpo demasiado grande", { status: 413 });

  const signature = Buffer.from(req.headers.get("x-hub-signature-256") ?? "");
  const expected = Buffer.from("sha256=" + createHmac("sha256", secret).update(raw).digest("hex"));
  if (signature.length === 0 || signature.length !== expected.length || !timingSafeEqual(signature, expected)) {
    return new Response("Firma no válida", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw.toString("utf8"));
  } catch {
    return new Response("JSON no válido", { status: 400 });
  }

  try {
    await processEvents(parseInbound(payload));
  } catch {
    return new Response("Error interno", { status: 500 });
  }
  return Response.json({ ok: true });
}
