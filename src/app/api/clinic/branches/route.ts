import { createBranch, listBranches } from "@/lib/branches";
import { branchInput, branchResponse } from "@/lib/branches-http";
import { apiPermiso } from "@/lib/guardas";
import { error, leerJson, respuestaJson } from "@/lib/support/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const user = await apiPermiso("GET /api/clinic/branches");
  if (user instanceof Response) return error("No autorizado", user.status);
  return respuestaJson({ branches: await listBranches(user) });
}

export async function POST(req: Request): Promise<Response> {
  const user = await apiPermiso("POST /api/clinic/branches");
  if (user instanceof Response) return error("No autorizado", user.status);
  const body = await leerJson(req);
  if (!body.ok) return body.res;
  return branchResponse(async () => respuestaJson({ branch: await createBranch(user, branchInput(body.value)) }, 201));
}
