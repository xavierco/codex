import { readClinicDocument } from "@/lib/paperwork";
import { fileResponse } from "@/lib/file-response";
import { currentUser } from "@/lib/session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("No autorizado", { status: 401 });
  if (user.role !== "odontologo") return new Response("No permitido", { status: 403 });
  const file = await readClinicDocument(user, (await params).id);
  if (!file) return new Response("No encontrado", { status: 404 });
  return fileResponse(file, file.title);
}
