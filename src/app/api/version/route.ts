import { version } from "@/lib/version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Para que una pestaña abierta note que la aplicación se actualizó. Solo el identificador de la compilación. */
export function GET(): Response {
  return Response.json({ v: version() }, { headers: { "cache-control": "no-store" } });
}
