import { UserError } from "@/lib/core";
import { exportPatients, exportSheet, PATIENT_HEADER, toCsv } from "@/lib/patient-io";
import { apiPermiso } from "@/lib/guardas";
import { dateKey } from "@/lib/time";
import { buildXlsx } from "@/lib/xlsx";

export async function GET(request: Request) {
  const user = await apiPermiso("GET /api/pacientes/exportar");
  if (user instanceof Response) return user;
  const format = new URL(request.url).searchParams.get("formato");
  if (format !== "excel" && format !== "csv") return new Response("Formato no válido", { status: 400 });
  try {
    const rows = await exportPatients(user);
    const name = `pacientes-${dateKey()}`;
    if (format === "excel") {
      return new Response(new Uint8Array(buildXlsx([exportSheet(rows)])), {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="${name}.xlsx"`,
          "cache-control": "private, no-store",
        },
      });
    }
    return new Response(toCsv(PATIENT_HEADER, rows), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${name}.csv"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof UserError) return new Response(error.message, { status: 400 });
    throw error;
  }
}
