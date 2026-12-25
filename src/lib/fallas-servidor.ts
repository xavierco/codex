/** Lo que Next entrega a onRequestError. Aparte de fallas.ts porque mira la sesión (y accounts trae media aplicación). */
import { userBySession } from "./accounts";
import { anotarFalla, codigoDe, rutaDe } from "./fallas";

type Pedido = { headers: Record<string, string | string[] | undefined> };

export async function anotarErrorDeServidor(error: unknown, pedido: Pedido, contexto: { routePath: string }): Promise<void> {
  try {
    const e = (typeof error === "object" && error !== null ? error : {}) as { name?: string; message?: string; digest?: string };
    // Un aviso para la persona («esa hora está ocupada») o un salto de Next no son fallas.
    if (e.name === "UserError" || String(e.digest ?? "").startsWith("NEXT_")) return;
    const token = /(?:^|;\s*)odonto_sesion=([^;]+)/.exec(String(pedido.headers.cookie ?? ""))?.[1];
    const user = token ? await userBySession(token).catch(() => null) : null;
    const vieja = /Failed to find Server Action/.test(String(e.message ?? "")); // solo para clasificar: no se guarda
    await anotarFalla({
      tipo: vieja ? "version" : "servidor",
      codigo: vieja ? "VersionViejaError" : codigoDe(error),
      ruta: rutaDe(contexto.routePath),
      clinicId: user?.clinicId,
      userId: user?.id,
    });
  } catch {
    // Registrar nunca empeora la falla.
  }
}
