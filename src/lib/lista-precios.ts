// La lista de precios en pantalla (Nuevo cobro y Ajustes): orden, búsqueda y líneas del cobro. Sin base de datos.
import { enUsd, formatUsd, methodOf, parseCents, parseRate, saldoDe, seExcede } from "./money";
import { clave } from "./precios";

/** Alfabético en español: tildes y mayúsculas no mueven nada, y la ñ va después de la n. */
export const porNombre = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "es");

export const filtrar = <T extends { texto: string }>(items: T[], busca: string) => items.filter((i) => clave(i.texto).includes(clave(busca)));

export type Line = { key: number; name: string; usd: string };
const VACIA: Line = { key: 0, name: "", usd: "" };
export const lineaVacia = () => [VACIA];

export function agregar(lines: Line[], name = "", usd = ""): Line[] {
  const next = { key: Math.max(0, ...lines.map((l) => l.key)) + 1, name, usd };
  // La primera línea vacía se rellena en vez de dejarla suelta.
  return lines.length === 1 && !lines[0].name && !lines[0].usd ? [next] : [...lines, next];
}

/** Siempre queda al menos una línea donde escribir. */
export function quitar(lines: Line[], key: number): Line[] {
  const quedan = lines.filter((l) => l.key !== key);
  return quedan.length ? quedan : [{ ...VACIA, key: key + 1 }];
}

export const veces = (lines: Line[], name: string) => lines.filter((l) => l.name === name).length;

export const totalCents = (lines: Line[]) => lines.reduce((sum, l) => sum + (parseCents(l.usd) ?? 0), 0);

/** Texto del botón del cobro: lo que va a pasar, con las mismas cuentas del servidor. Si algo está mal, queda el de siempre. */
export function textoGuardar(lines: Line[], pago: { method: string; amount: string }, rate: string): string {
  const generico = "Guardar cobro";
  const usadas = lines.filter((l) => l.name.trim() || l.usd.trim());
  if (!usadas.length || usadas.some((l) => !l.name.trim() || !parseCents(l.usd))) return generico;
  const total = totalCents(usadas);
  if (!pago.amount.trim()) return saldoDe(total, 0) ? `Guardar sin pago, quedan debiendo ${formatUsd(total)}` : generico;
  const amount = parseCents(pago.amount);
  const usable = parseRate(rate);
  const metodo = methodOf(pago.method);
  if (!amount || !usable || !metodo) return generico;
  const usd = enUsd(amount, metodo.currency, usable);
  if (seExcede(usd, total)) return generico;
  const queda = saldoDe(total, usd);
  return queda ? `Guardar con abono, quedan debiendo ${formatUsd(queda)}` : "Guardar cobro pagado";
}
