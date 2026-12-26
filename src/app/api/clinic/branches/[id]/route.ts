import { removeBranch, updateBranch } from "@/lib/branches";
import { branchInput, branchResponse } from "@/lib/branches-http";
import { apiPermiso } from "@/lib/guardas";
import { error, leerJson, mismoOrigen, respuestaJson } from "@/lib/support/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx): Promise<Response> {
  const user = await apiPermiso("PATCH /api/clinic/branches/[id]");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  const { id } = await params;
  return branchResponse(async () => respuestaJson({ branch: await updateBranch(user, id, branchInput(body.value)) }));
}

export async function DELETE(req: Request, { params }: Ctx): Promise<Response> {
  const user = await apiPermiso("DELETE /api/clinic/branches/[id]");
  if (user instanceof Response) return error("No autorizado", user.status);
  if (!mismoOrigen(req)) return error("Origen no permitido.", 403);
  const { id } = await params;
  return branchResponse(async () => respuestaJson({ result: await removeBranch(user, id) }));
}
