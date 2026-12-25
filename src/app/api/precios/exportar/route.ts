import { UserError } from "@/lib/core";
import { apiPermiso } from "@/lib/guardas";
import { exportarPrecios, PLANTILLA_PRECIOS, preciosCsv, preciosXlsx } from "@/lib/precios-io";
import { dateKey } from "@/lib/time";

/** La lista de precios, o con «plantilla» un archivo de ejemplo con las mismas columnas. */
export async function GET(request: Request) {
  const user = await apiPermiso("GET /api/precios/exportar");
  if (user instanceof Response) return user;
  const params = new URL(request.url).searchParams;
  const format = params.get("formato");
  if (format !== "excel" && format !== "csv") return new Response("Formato no válido", { status: 400 });
  try {
    const plantilla = params.has("plantilla");
    const lista = plantilla ? PLANTILLA_PRECIOS : await exportarPrecios(user);
    const name = `${plantilla ? "plantilla-precios" : `precios-${dateKey()}`}.${format === "excel" ? "xlsx" : "csv"}`;
    return new Response(format === "excel" ? new Uint8Array(preciosXlsx(lista)) : preciosCsv(lista), {
      headers: {
        "content-type": format === "excel" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof UserError) return new Response(error.message, { status: 400 });
    throw error;
  }
}
