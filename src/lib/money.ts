// Sin dependencias de servidor: también lo usan los formularios del navegador.
// Los montos son céntimos enteros y la tasa se opera con 8 decimales, sin errores de redondeo binario.
export type Currency = "USD" | "VES";

export const METHODS: { key: string; label: string; currency: Currency }[] = [
  { key: "efectivo_usd", label: "Efectivo USD", currency: "USD" },
  { key: "zelle", label: "Zelle", currency: "USD" },
  { key: "otro_usd", label: "Otro en USD (Binance, etc.)", currency: "USD" },
  { key: "pago_movil", label: "Pago móvil", currency: "VES" },
  { key: "punto", label: "Punto de venta", currency: "VES" },
  { key: "transferencia", label: "Transferencia Bs", currency: "VES" },
  { key: "efectivo_bs", label: "Efectivo Bs", currency: "VES" },
];
export const methodOf = (key: string) => METHODS.find((m) => m.key === key);

/** Acepta «1.234,56», «1234,56», «1234.56» y «1.500» (mil quinientos). */
function normalizeNumber(text: string): string | null {
  let value = text.trim().replace(/\s/g, "");
  if (value.includes(",")) value = value.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(value) ? value : null;
}

export function parseCents(text: string): number | null {
  const value = normalizeNumber(text);
  if (!value || !/^\d{1,13}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, decimals = ""] = value.split(".");
  return Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
}

/** Devuelve la tasa como texto con 8 decimales. El BCV la publica con coma: «948,46380000». */
export function parseRate(text: string): string | null {
  let value = text.trim().replace(/\s/g, "");
  if (value.includes(",")) value = value.replace(/\./g, "").replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,8})?$/.test(value) || Number(value) <= 0) return null;
  const [whole, decimals = ""] = value.split(".");
  return `${Number(whole)}.${decimals.padEnd(8, "0")}`;
}

const SCALE = 100_000_000n;
const rateUnits = (rate: string) => BigInt(parseRate(rate.replace(".", ","))!.replace(".", ""));
/** División de enteros redondeando la mitad hacia arriba. */
const divide = (a: bigint, b: bigint) => Number((a * 2n + b) / (b * 2n));

export const bsFromUsd = (usdCents: number, rate: string) => divide(BigInt(usdCents) * rateUnits(rate), SCALE);
export const usdFromBs = (bsCents: number, rate: string) => divide(BigInt(bsCents) * SCALE, rateUnits(rate));

function format(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const [whole, decimals] = (Math.abs(cents) / 100).toFixed(2).split(".");
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${decimals}`;
}
export const formatUsd = (cents: number) => `USD ${format(cents)}`;
export const formatBs = (cents: number) => `Bs. ${format(cents)}`;
export const formatMoney = (cents: number, currency: Currency) => (currency === "USD" ? formatUsd(cents) : formatBs(cents));
export const formatRate = (rate: string) => Number(rate).toFixed(4).replace(".", ",");

// Cuentas del pago: las usan el servidor y el botón del cobro, para que nunca digan cosas distintas.
export const enUsd = (cents: number, currency: Currency, rate: string) => (currency === "USD" ? cents : usdFromBs(cents, rate));
/** Saldos de uno o dos céntimos son redondeo de la tasa, no deuda. */
export const saldoDe = (total: number, pagado: number) => (total - pagado <= 2 ? 0 : total - pagado);
/** Por el mismo redondeo, un pago puede pasarse del saldo hasta 6 céntimos. */
export const seExcede = (pago: number, saldo: number) => pago > saldo + 6;
/** Pago mixto: los tramos deben sumar el total, con el mismo margen de redondeo de la tasa. */
export const cuadra = (suma: number, total: number) => Math.abs(suma - total) <= 6;
/** Céntimos como se escriben en un formulario: «1234,50». */
export const aCampo = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
