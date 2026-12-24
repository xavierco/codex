import { getLogo } from "@/lib/logo";
import { currentUser } from "@/lib/session";

/** El parámetro ?v= solo sirve para romper la caché del navegador; el contenido lo decide el servidor. */
export async function GET() {
  const user = await currentUser();
  if (!user) return new Response("No autorizado", { status: 401 });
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
