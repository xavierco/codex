import { UserError } from "@/lib/core";
import { apiPermiso } from "@/lib/guardas";
import { paqueteMensual } from "@/lib/seniat";

/** ?mes=AAAA-MM&sede=ID (opcional). */
export async function GET(request: Request) {
  const user = await apiPermiso("GET /api/seniat/paquete");
  if (user instanceof Response) return user;
  const params = new URL(request.url).searchParams;
  const month = params.get("mes") ?? "";
  try {
    const body = await paqueteMensual(user, month, params.get("sede") ?? "");
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="carpeta-seniat-${month}.zip"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof UserError) return new Response(error.message, { status: 400 });
    throw error;
  }
}
