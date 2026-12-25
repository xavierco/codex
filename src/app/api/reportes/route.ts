import { apiPermiso } from "@/lib/guardas";
import { hojas, rango } from "@/lib/reportes";
import { buildXlsx } from "@/lib/xlsx";

export async function GET(request: Request) {
  const user = await apiPermiso("GET /api/reportes");
  if (user instanceof Response) return user;
  const q = new URL(request.url).searchParams;
  const r = rango(q.get("periodo") ?? "", q.get("desde") ?? "", q.get("hasta") ?? "");
  return new Response(new Uint8Array(buildXlsx(await hojas(user, r))), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="reporte-${r.desde}-a-${r.hasta}.xlsx"`,
      "cache-control": "private, no-store",
    },
  });
}
