/** Respuesta para mostrar en el navegador una foto o PDF guardado en la base. */
export function fileResponse(file: { mime: string; content: Uint8Array }, title: string, descargar = false): Response {
  const extension = file.mime === "application/pdf" ? "pdf" : file.mime.split("/")[1];
  // Un CSV nunca se abre en la página: siempre se descarga.
  const modo = descargar || file.mime === "text/csv" ? "attachment" : "inline";
  return new Response(new Uint8Array(file.content), {
    headers: {
      "content-type": file.mime,
      "content-disposition": `${modo}; filename*=UTF-8''${encodeURIComponent(`${title}.${extension}`)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
