import { exportSheet, PATIENT_HEADER, toCsv } from "@/lib/patient-io";
import { apiPermiso } from "@/lib/guardas";
import { buildXlsx } from "@/lib/xlsx";

/** Plantilla vacía: solo la cabecera que reconoce la importación. */
export async function GET(request: Request) {
  const user = await apiPermiso("GET /api/pacientes/plantilla");
  if (user instanceof Response) return user;
  const format = new URL(request.url).searchParams.get("formato");
  if (format !== "excel" && format !== "csv") return new Response("Formato no válido", { status: 400 });
  if (format === "excel") {
    return new Response(new Uint8Array(buildXlsx([exportSheet([])])), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="plantilla-pacientes.xlsx"',
        "cache-control": "private, no-store",
      },
    });
  }
  return new Response(toCsv(PATIENT_HEADER, []), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="plantilla-pacientes.csv"',
      "cache-control": "private, no-store",
    },
  });
}
