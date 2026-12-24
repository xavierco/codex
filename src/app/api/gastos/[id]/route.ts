import { readSupport } from "@/lib/expenses";
import { fileResponse } from "@/lib/file-response";
import { apiPermiso } from "@/lib/guardas";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await apiPermiso("GET /api/gastos/[id]");
  if (user instanceof Response) return user;
  const file = await readSupport(user, (await params).id);
  if (!file) return new Response("No encontrado", { status: 404 });
  return fileResponse(file, "soporte");
}
