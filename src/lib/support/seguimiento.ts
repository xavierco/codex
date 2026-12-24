/** Estado visible de una solicitud. Lo marca soporte (herramienta) o el código; nunca la IA. */

export type Etapa = "recibida" | "en_revision" | "causa" | "probando" | "lista";
export type Fila = { id: string; numero: string; status: string; etapa: Etapa | null; cambio: Date | string };
export type Caso = { numero: string; estado: string; hora: string; abierto: boolean };

/** Columnas de una Fila. */
export const FILA = "id, numero, status, etapa, greatest(turno_at, coalesce(etapa_at, turno_at), coalesce(resolved_at, turno_at)) as cambio";

const ETIQUETAS: Record<Etapa, string> = { recibida: "Recibida", en_revision: "En revisión", causa: "Causa encontrada", probando: "Probando la solución", lista: "Lista para publicar" };

export const estadoDe = (f: Pick<Fila, "status" | "etapa">) =>
  f.status === "resuelto" ? "Resuelta" : f.status === "espera_cliente" ? "Esperando tu respuesta" : f.status === "en_curso" ? "Solución enviada, falta tu confirmación" : ETIQUETAS[f.etapa ?? "recibida"];

export const hora = (fecha: Date | string) =>
  new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(fecha));

export const casoDe = (f: Fila): Caso => ({ numero: f.numero, estado: estadoDe(f), hora: hora(f.cambio), abierto: f.status !== "resuelto" });
