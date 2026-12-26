/** Clave de operación de un formulario de dinero: igual mientras se reintente lo mismo, nueva si cambia algo. */
export type OpKey = { huella: string; key: string };

const nueva = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export function opKeyFor(previa: OpKey | null, data: FormData): OpKey {
  const huella = JSON.stringify([...data.entries()].filter(([k]) => k !== "op_key").map(([k, v]) => [k, typeof v === "string" ? v : v.name]));
  return previa?.huella === huella ? previa : { huella, key: nueva() };
}
