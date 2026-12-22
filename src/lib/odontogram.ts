// Sin dependencias de servidor: también lo usan los componentes del navegador.
export type Surface = "O" | "M" | "D" | "V" | "L";
export const SURFACES: { key: Surface; label: string }[] = [
  { key: "O", label: "Oclusal / incisal" },
  { key: "M", label: "Mesial" },
  { key: "D", label: "Distal" },
  { key: "V", label: "Vestibular" },
  { key: "L", label: "Lingual / palatino" },
];

export type Condition = { key: string; label: string; color: string; onSurface: boolean; onTooth: boolean; mark?: string };
export const CONDITIONS: Condition[] = [
  { key: "sano", label: "Sano (quitar marca)", color: "transparent", onSurface: true, onTooth: true },
  { key: "caries", label: "Caries", color: "#dc2626", onSurface: true, onTooth: false },
  { key: "obturado", label: "Obturado", color: "#2563eb", onSurface: true, onTooth: false },
  { key: "sellante", label: "Sellante", color: "#16a34a", onSurface: true, onTooth: false },
  { key: "fractura", label: "Fractura", color: "#d97706", onSurface: true, onTooth: true, mark: "F" },
  { key: "ausente", label: "Ausente", color: "#475569", onSurface: false, onTooth: true, mark: "✕" },
  { key: "extraccion", label: "Extracción indicada", color: "#dc2626", onSurface: false, onTooth: true, mark: "Ex" },
  { key: "endodoncia", label: "Endodoncia", color: "#7c3aed", onSurface: false, onTooth: true, mark: "En" },
  { key: "corona", label: "Corona", color: "#ca8a04", onSurface: false, onTooth: true, mark: "Co" },
  { key: "implante", label: "Implante", color: "#0f766e", onSurface: false, onTooth: true, mark: "Im" },
];

export const PERMANENT = {
  upper: [[18, 17, 16, 15, 14, 13, 12, 11], [21, 22, 23, 24, 25, 26, 27, 28]],
  lower: [[48, 47, 46, 45, 44, 43, 42, 41], [31, 32, 33, 34, 35, 36, 37, 38]],
};
export const DECIDUOUS = {
  upper: [[55, 54, 53, 52, 51], [61, 62, 63, 64, 65]],
  lower: [[85, 84, 83, 82, 81], [71, 72, 73, 74, 75]],
};

const VALID_TEETH = new Set([PERMANENT, DECIDUOUS].flatMap((set) => [...set.upper, ...set.lower].flat()));
export const isTooth = (tooth: number) => VALID_TEETH.has(tooth);
export const isUpper = (tooth: number) => [1, 2, 5, 6].includes(Math.floor(tooth / 10));
/** Cuadrantes del lado derecho del paciente: se dibujan a la izquierda y su mesial queda a la derecha. */
export const isPatientRight = (tooth: number) => [1, 4, 5, 8].includes(Math.floor(tooth / 10));

export type ToothRecord = { tooth: number; surface: Surface | null; condition: string };
export type ToothState = { whole: string | null; surfaces: Partial<Record<Surface, string>> };

/** El estado actual sale de aplicar los registros en orden; nada se sobrescribe en la base. */
export function chartState(records: ToothRecord[]): Map<number, ToothState> {
  const chart = new Map<number, ToothState>();
  for (const record of records) {
    const state = chart.get(record.tooth) ?? { whole: null, surfaces: {} };
    if (record.surface) {
      if (state.whole === "ausente") state.whole = null;
      if (record.condition === "sano") delete state.surfaces[record.surface];
      else state.surfaces[record.surface] = record.condition;
    } else if (record.condition === "sano") {
      state.whole = null;
      state.surfaces = {};
    } else {
      state.whole = record.condition;
      if (record.condition === "ausente" || record.condition === "implante") state.surfaces = {};
    }
    chart.set(record.tooth, state);
  }
  return chart;
}
