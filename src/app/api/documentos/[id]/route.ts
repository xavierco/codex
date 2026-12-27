import { readClinicDocument } from "@/lib/paperwork";
import { fileResponse } from "@/lib/file-response";
import { apiPermiso } from "@/lib/guardas";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await apiPermiso("GET /api/documentos/[id]");
  if (user instanceof Response) return user;
  const file = await readClinicDocument(user, (await params).id);
  if (!file) return new Response("No encontrado", { status: 404 });
  return fileResponse(file, file.title, new URL(request.url).searchParams.has("descargar"));
}
