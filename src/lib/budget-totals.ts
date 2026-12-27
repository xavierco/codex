/** Cuentas de un presupuesto. Sin dependencias de servidor. */
export const ESTADOS_ETAPA = [
  { key: "pendiente", label: "Pendiente" },
  { key: "aceptada", label: "Aceptada" },
  { key: "en_curso", label: "En curso" },
  { key: "completada", label: "Completada" },
  { key: "cancelada", label: "Cancelada" },
] as const;
export type EstadoEtapa = (typeof ESTADOS_ETAPA)[number]["key"];
export type BudgetItem = { id: string; stage_id: string | null; name: string; usd_cents: number };
export type BudgetStage = { id: string; name: string; position: number; status: EstadoEtapa; accepted_at: Date | null };

/** Aceptada alguna vez: su nombre y sus tratamientos ya no se cambian, aunque luego se cancele. */
export const bloqueada = (s: Pick<BudgetStage, "status" | "accepted_at">) => !!s.accepted_at || ["aceptada", "en_curso", "completada"].includes(s.status);

/** A qué estados puede pasar una etapa (incluido el suyo). Lo aceptado no vuelve a «Pendiente». */
export function transiciones(s: Pick<BudgetStage, "status" | "accepted_at">): EstadoEtapa[] {
  if (s.status === "pendiente" && !s.accepted_at) return ESTADOS_ETAPA.map((e) => e.key);
  const desde: Record<EstadoEtapa, EstadoEtapa[]> = {
    pendiente: ["aceptada", "cancelada"],
    aceptada: ["en_curso", "completada", "cancelada"],
    en_curso: ["aceptada", "completada", "cancelada"],
    completada: ["en_curso"],
    cancelada: s.accepted_at ? ["aceptada"] : ["pendiente"],
  };
  return [s.status, ...desde[s.status]];
}

export const sumaItems = (items: BudgetItem[]) => items.reduce((t, i) => t + i.usd_cents, 0);

/** El total no incluye las etapas canceladas; el avance se mide sobre las que siguen en pie. */
export function resumen({ items, stages }: { items: BudgetItem[]; stages: BudgetStage[] }) {
  const canceladas = new Set(stages.filter((s) => s.status === "cancelada").map((s) => s.id));
  const vivas = stages.filter((s) => s.status !== "cancelada");
  return {
    total: sumaItems(items.filter((i) => !i.stage_id || !canceladas.has(i.stage_id))),
    sinEtapa: items.filter((i) => !i.stage_id),
    etapas: stages.map((s) => {
      const suyos = items.filter((i) => i.stage_id === s.id);
      return { ...s, items: suyos, subtotal: sumaItems(suyos) };
    }),
    completadas: vivas.filter((s) => s.status === "completada").length,
    activas: vivas.length,
  };
}
