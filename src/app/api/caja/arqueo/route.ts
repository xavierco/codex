import { arqueoDelDia, cerrarCaja, cierres } from "@/lib/arqueo";
import { UserError } from "@/lib/core";
import { apiPermiso } from "@/lib/guardas";
import { error, leerJson, respuestaJson } from "@/lib/support/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function responder(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UserError) return error(e.message, 400);
    throw e;
  }
}

/** ?dia=AAAA-MM-DD&sede=ID (ambos opcionales). Montos en céntimos. */
export async function GET(req: Request): Promise<Response> {
  const user = await apiPermiso("GET /api/caja/arqueo");
  if (user instanceof Response) return error("No autorizado", user.status);
  const params = new URL(req.url).searchParams;
  const sede = params.get("sede") ?? "";
  return responder(async () => respuestaJson({ ...(await arqueoDelDia(user, params.get("dia") ?? undefined, sede)), cierres: await cierres(user, sede) }));
}

/** { dia?, sede?, contado: { efectivo_usd: "10,00", … }, notas?, op_key? } */
export async function POST(req: Request): Promise<Response> {
  const user = await apiPermiso("POST /api/caja/arqueo");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { dia, sede, contado, notas, op_key } = body.value as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : undefined);
  const counted = Object.fromEntries(Object.entries((contado ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]));
  return responder(async () =>
    respuestaJson({ id: await cerrarCaja(user, { day: text(dia), branchId: text(sede), counted, notes: text(notas) }, text(op_key)) }, 201));
}
