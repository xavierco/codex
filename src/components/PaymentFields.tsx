"use client";

import { useRef, useState } from "react";
import { aCampo, bsFromUsd, cuadra, enUsd, formatBs, formatMoney, formatUsd, METHODS, methodOf, parseCents, parseRate, usdFromBs } from "@/lib/money";

/** Forma de pago y monto, mostrando a cuánto equivale en la otra moneda. Se puede dividir en varios medios. */
type Props = {
  balance: number; rate: string; optional?: boolean; onPago?: (pago: { method: string; amount: string }) => void;
  /** Sedes activas; solo se pregunta si hay más de una (la primera es la principal). */
  sedes?: { id: string; name: string }[];
};
type Tramo = { key: number; method: string; amount: string };

export default function PaymentFields({ balance, rate, optional, onPago, sedes = [] }: Props) {
  const [tramos, setTramos] = useState<Tramo[]>([{ key: 0, method: METHODS[0].key, amount: "" }]);
  const [escrito, setEscrito] = useState<string | null>(null);
  const siguiente = useRef(1);
  const mixto = tramos.length > 1;
  const usable = rate ? parseRate(rate) : null;

  const totalTexto = escrito ?? (balance > 0 ? aCampo(balance) : "");
  const total = parseCents(totalTexto) ?? 0;
  const usdDe = (t: Tramo) => {
    const cents = parseCents(t.amount);
    const currency = methodOf(t.method)!.currency;
    return !cents || (currency === "VES" && !usable) ? 0 : enUsd(cents, currency, usable ?? "1");
  };
  const suma = tramos.reduce((t, x) => t + usdDe(x), 0);

  // El botón del cobro habla de un solo medio: en pago mixto recibe la suma en USD.
  const avisar = (lista: Tramo[]) => {
    if (lista.length === 1) return onPago?.({ method: lista[0].method, amount: lista[0].amount });
    const enDolares = lista.reduce((t, x) => t + usdDe(x), 0);
    onPago?.({ method: "efectivo_usd", amount: enDolares ? aCampo(enDolares) : "" });
  };
  const guardar = (lista: Tramo[]) => { setTramos(lista); avisar(lista); };
  const cambiar = (key: number, patch: Partial<Tramo>) => guardar(tramos.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  return (
    <>
      {mixto && (
        <label>Total de este pago (USD)
          <input name="split_total" value={totalTexto} inputMode="decimal" autoComplete="off" required={!optional} onChange={(e) => setEscrito(e.target.value)} />
        </label>
      )}
      {tramos.map((t, i) => {
        const currency = methodOf(t.method)!.currency;
        const cents = parseCents(t.amount);
        // «Todo» con un medio; «Resto» con varios: lo que falta para el total.
        const falta = mixto ? Math.max(0, total - (suma - usdDe(t))) : balance;
        const full = currency === "USD" ? falta : usable ? bsFromUsd(falta, usable) : 0;
        const campos = (
          <>
            <div className="row">
              <label>Forma de pago{mixto ? ` ${i + 1}` : ""}
                <select name="method" value={t.method} onChange={(e) => cambiar(t.key, { method: e.target.value, amount: "" })}>
                  {METHODS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                </select>
              </label>
              <label>Monto en {currency === "USD" ? "USD" : "Bs."}{optional && !mixto ? " (vacío: queda por cobrar)" : ""}
                <input name="amount" value={t.amount} inputMode="decimal" autoComplete="off" required={!optional} onChange={(e) => cambiar(t.key, { amount: e.target.value })} />
              </label>
            </div>
            {/* Al revés para que «Todo» quede debajo del monto. */}
            <div className="actions atajo">
              {full > 0 && (
                <button type="button" className="button todo" onClick={() => cambiar(t.key, { amount: aCampo(full) })}>
                  {mixto ? "Resto" : "Todo"}: {formatMoney(full, currency)}
                </button>
              )}
              {cents && usable ? (
                <span className="muted">= {currency === "USD" ? formatBs(bsFromUsd(cents, usable)) : formatUsd(usdFromBs(cents, usable))}</span>
              ) : null}
              {mixto && <button type="button" className="button ghost" onClick={() => guardar(tramos.filter((x) => x.key !== t.key))}>Quitar</button>}
            </div>
            <label>Referencia (opcional) <input name="reference" autoComplete="off" placeholder="Últimos dígitos del pago móvil…" /></label>
          </>
        );
        return mixto ? <fieldset key={t.key}>{campos}</fieldset> : <div key={t.key} className="stack">{campos}</div>;
      })}
      {mixto && (
        <p className={total && cuadra(suma, total) ? "notice ok" : "notice warn"} role="status">
          Suma: {formatUsd(suma)}
          {!total ? "" : cuadra(suma, total) ? " · cuadra" : suma < total ? ` · faltan ${formatUsd(total - suma)}` : ` · sobran ${formatUsd(suma - total)}`}
        </p>
      )}
      <button type="button" className="button ghost" onClick={() => guardar([...tramos, { key: siguiente.current++, method: METHODS.find((m) => !tramos.some((t) => t.method === m.key))?.key ?? METHODS[0].key, amount: "" }])}>
        {mixto ? "+ Otra forma de pago" : "+ Dividir en varias formas de pago"}
      </button>
      {sedes.length > 1 && (
        <label>Sede donde se cobró
          <select name="branch_id" defaultValue={sedes[0].id}>
            {sedes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
    </>
  );
}
