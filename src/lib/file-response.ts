/** Respuesta para mostrar en el navegador una foto o PDF guardado en la base. */
export function fileResponse(file: { mime: string; content: Uint8Array }, title: string): Response {
  const extension = file.mime === "application/pdf" ? "pdf" : file.mime.split("/")[1];
  return new Response(new Uint8Array(file.content), {
    headers: {
      "content-type": file.mime,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(`${title}.${extension}`)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
