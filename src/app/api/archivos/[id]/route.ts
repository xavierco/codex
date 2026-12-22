import { readAttachment } from "@/lib/documents";
import { currentUser } from "@/lib/session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("No autorizado", { status: 401 });
  if (user.role !== "odontologo") return new Response("No permitido", { status: 403 });
  const file = await readAttachment(user, (await params).id);
  if (!file) return new Response("No encontrado", { status: 404 });
  const extension = file.mime === "application/pdf" ? "pdf" : file.mime.split("/")[1];
  const name = encodeURIComponent(`${file.title}.${extension}`);
  return new Response(Buffer.from(file.content), {
    headers: {
      "content-type": file.mime,
      "content-disposition": `inline; filename*=UTF-8''${name}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
