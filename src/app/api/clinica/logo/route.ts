import { getLogo } from "@/lib/logo";
import { apiPermiso } from "@/lib/guardas";

/** El parámetro ?v= solo sirve para romper la caché del navegador; el contenido lo decide el servidor. */
export async function GET() {
  const user = await apiPermiso("GET /api/clinica/logo");
  if (user instanceof Response) return user;
  const logo = await getLogo(user.clinicId);
  if (!logo) return new Response("No encontrado", { status: 404 });
  return new Response(new Uint8Array(logo.content), {
    headers: {
      "content-type": logo.mime,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
      "cache-control": "private, max-age=300",
      "content-disposition": "inline",
    },
  });
}
