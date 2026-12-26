// API interna local. Escucha en 127.0.0.1 por defecto y exige token compartido en TODAS las rutas.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isAuthorized } from "./auth.js";
import { isValidClinicId } from "./clinic-id.js";
import type { SessionManager } from "./sessions.js";
import type { SessionRow, Store } from "./store.js";

export type ServerOptions = { token: string | undefined; manager: SessionManager; store: Store; host?: string; aiKeyConfigured?: boolean };

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 4096) throw new Error("body_too_large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

/** Vista pública del estado: nunca incluye credenciales ni el texto crudo del QR. */
export function publicStatus(row: SessionRow, hasQr: boolean) {
  return {
    clinic_id: row.clinic_id,
    state: row.state,
    phone: row.phone,
    last_connected_at: row.last_connected_at ? new Date(row.last_connected_at).toISOString() : null,
    enabled: row.enabled,
    dry_run: row.dry_run,
    max_per_hour: row.max_per_hour,
    max_per_day: row.max_per_day,
    window_start_hour: row.window_start_hour,
    window_end_hour: row.window_end_hour,
    last_error: row.last_error,
    has_qr: hasQr,
    use_polls: row.use_polls !== false,
    disconnected_at: row.disconnected_at ? new Date(row.disconnected_at).toISOString() : null,
    disconnect_reason: row.disconnect_reason ?? null,
  };
}

export function createApi(o: ServerOptions): Server {
  return createServer(async (req, res) => {
    try {
      // 1) Autenticación ANTES de mirar ruta, método o cuerpo. Sin token configurado: todo rechazado.
      if (!isAuthorized(req.headers.authorization, o.token)) return json(res, 401, { error: "no_autorizado" });

      const url = new URL(req.url ?? "/", "http://localhost");
      const m = /^\/clinics\/([^/]+)\/(status|qr|connect|regenerate-qr|disconnect|enabled|dry-run)$/.exec(url.pathname);
      if (!m) return json(res, 404, { error: "no_encontrado" });
      let clinicId = "";
      try { clinicId = decodeURIComponent(m[1]); } catch { /* % mal formado */ }
      if (!isValidClinicId(clinicId)) return json(res, 400, { error: "clinic_id_invalido" });
      const action = m[2];
      const isGet = action === "status" || action === "qr";
      if (req.method !== (isGet ? "GET" : "POST")) return json(res, 405, { error: "metodo_no_permitido" });

      const status = async () => {
        const row = await o.store.getSession(clinicId);
        return row ? { ...publicStatus(row, o.manager.hasQr(clinicId)), ai_key: !!o.aiKeyConfigured } : null;
      };

      if (action === "status") {
        const s = await status();
        return json(res, 200, s ?? { clinic_id: clinicId, state: "disconnected", enabled: false, dry_run: true, has_qr: false, ai_key: !!o.aiKeyConfigured });
      }
      if (action === "qr") {
        return json(res, 200, { qr: await o.manager.qrDataUrl(clinicId), state: (await status())?.state ?? "disconnected" });
      }
      if (action === "connect") {
        await o.manager.start(clinicId);
        return json(res, 200, await status());
      }
      if (action === "regenerate-qr") {
        const ok = await o.manager.regenerateQr(clinicId);
        return ok ? json(res, 200, await status()) : json(res, 409, { error: "ya_conectado" });
      }
      if (action === "disconnect") {
        await o.manager.disconnect(clinicId);
        return json(res, 200, await status());
      }
      const body = await readJson(req);
      const key = action === "enabled" ? "enabled" : "dry_run";
      if (typeof body[key] !== "boolean") return json(res, 400, { error: "valor_invalido" });
      await o.store.ensureSession(clinicId);
      await o.store.patchSession(clinicId, action === "enabled" ? { enabled: body.enabled as boolean } : { dry_run: body.dry_run as boolean });
      // Reactivar tras el freno automático: la sesión deja de estar «en pausa», si no nunca volvería a enviar.
      if (action === "enabled" && body.enabled === true && (await o.store.getSession(clinicId))?.state === "paused") {
        await o.store.patchSession(clinicId, { state: o.manager.isConnected(clinicId) ? "connected" : "disconnected", last_error: null });
      }
      return json(res, 200, await status());
    } catch (error) {
      // Mensaje genérico: nunca se devuelve el detalle del error.
      const code = error instanceof Error && error.message === "consultorio inexistente" ? 404 : 500;
      return json(res, code, { error: code === 404 ? "consultorio_inexistente" : "error_interno" });
    }
  });
}
