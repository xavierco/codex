import { readAttachment } from "@/lib/documents";
import { apiPermiso } from "@/lib/guardas";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await apiPermiso("GET /api/archivos/[id]");
  if (user instanceof Response) return user;
  const file = await readAttachment(user, (await params).id);
  if (!file) return new Response("No encontrado", { status: 404 });
  const extension = file.mime === "application/pdf" ? "pdf" : file.mime.split("/")[1];
  const name = encodeURIComponent(file.file_name ?? `${file.title}.${extension}`);
  // Solo fotos y PDF se muestran en el navegador: lo demás (Excel) siempre se descarga.
  const modo = file.mime === "application/pdf" || file.mime.startsWith("image/") ? "inline" : "attachment";
  return new Response(Buffer.from(file.content), {
    headers: {
      "content-type": file.mime,
      "content-disposition": `${modo}; filename*=UTF-8''${name}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
