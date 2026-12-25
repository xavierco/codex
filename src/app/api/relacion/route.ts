import { UserError } from "@/lib/core";
import { accountantPackage, monthReport, reportSheets } from "@/lib/report";
import { apiPermiso } from "@/lib/guardas";
import { buildXlsx } from "@/lib/xlsx";

export async function GET(request: Request) {
  const user = await apiPermiso("GET /api/relacion");
  if (user instanceof Response) return user;
  const url = new URL(request.url);
  const month = url.searchParams.get("mes") ?? "";
  const excel = url.searchParams.get("formato") === "excel";
  try {
    const body = excel ? buildXlsx(reportSheets(await monthReport(user, month))) : await accountantPackage(user, month);
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": excel ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/zip",
        "content-disposition": `attachment; filename="relacion-${month}.${excel ? "xlsx" : "zip"}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof UserError) return new Response(error.message, { status: 400 });
    throw error;
  }
}
