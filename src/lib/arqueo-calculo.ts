/** Cuentas del arqueo. Sin dependencias de servidor: el formulario muestra la diferencia con las mismas. */
import { type Currency, formatMoney, METHODS } from "./money";

export type Cobrado = { method: string; currency: Currency; amount_cents: number; usd_cents: number; bs_cents: number };
export type Medio = { method: string; label: string; currency: Currency; pagos: number; amount: number; usd: number; bs: number };
export type LineaCierre = { method: string; currency: Currency; expected: number; counted: number };

/** Un renglón por medio de pago con cobros, en el orden de la lista. */
export function desglose(pagos: Cobrado[]): Medio[] {
  return METHODS.flatMap((m) => {
    const suyos = pagos.filter((p) => p.method === m.key);
    if (!suyos.length) return [];
    const suma = (f: (p: Cobrado) => number) => suyos.reduce((t, p) => t + f(p), 0);
    return [{ method: m.key, label: m.label, currency: m.currency, pagos: suyos.length, amount: suma((p) => p.amount_cents), usd: suma((p) => p.usd_cents), bs: suma((p) => p.bs_cents) }];
  });
}

/** `enUsd` y `enBs`: lo recibido en cada moneda. `equivUsd` y `equivBs`: todo junto, a la tasa de cada pago. */
export function consolidado(medios: Medio[]) {
  const suma = (lista: Medio[], f: (m: Medio) => number) => lista.reduce((t, m) => t + f(m), 0);
  return {
    enUsd: suma(medios.filter((m) => m.currency === "USD"), (m) => m.amount),
    enBs: suma(medios.filter((m) => m.currency === "VES"), (m) => m.amount),
    equivUsd: suma(medios, (m) => m.usd),
    equivBs: suma(medios, (m) => m.bs),
  };
}

export function textoDiferencia(diff: number, currency: Currency): string {
  if (!diff) return "Cuadrado";
  return `${diff > 0 ? "Sobrante" : "Faltante"} ${formatMoney(Math.abs(diff), currency)}`;
}

/** USD y Bs nunca se compensan entre sí; un sobrante en un medio y un faltante en otro tampoco. */
export function estadoCierre(lines: LineaCierre[]): "cuadrado" | "sobrante" | "faltante" | "con diferencias" {
  const sobra = lines.some((l) => l.counted > l.expected);
  const falta = lines.some((l) => l.counted < l.expected);
  return sobra && falta ? "con diferencias" : sobra ? "sobrante" : falta ? "faltante" : "cuadrado";
}
