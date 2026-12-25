"use client";

import { useState } from "react";
import { bsFromUsd, formatBs, formatUsd, METHODS, methodOf, parseCents, parseRate, usdFromBs } from "@/lib/money";

/** Forma de pago y monto, mostrando a cuánto equivale en la otra moneda. */
type Props = { balance: number; rate: string; optional?: boolean; onPago?: (pago: { method: string; amount: string }) => void };

export default function PaymentFields({ balance, rate, optional, onPago }: Props) {
  const [method, setMethod] = useState(METHODS[0].key);
  const [amount, setAmount] = useState("");
  const poner = (m: string, a: string) => { setMethod(m); setAmount(a); onPago?.({ method: m, amount: a }); };
  const currency = methodOf(method)!.currency;
  const usable = rate ? parseRate(rate) : null;
  const cents = parseCents(amount);
  const full = currency === "USD" ? balance : usable ? bsFromUsd(balance, usable) : 0;

  return (
    <>
      <div className="row">
        <label>Forma de pago
          <select name="method" value={method} onChange={(e) => poner(e.target.value, "")}>
            {METHODS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </label>
        <label>Monto en {currency === "USD" ? "USD" : "Bs."}{optional ? " (vacío: queda por cobrar)" : ""}
          <input name="amount" value={amount} inputMode="decimal" autoComplete="off" required={!optional} onChange={(e) => poner(method, e.target.value)} />
        </label>
      </div>
      {/* Al revés para que «Todo» quede debajo del monto. */}
      <div className="actions atajo">
        {full > 0 && (
          <button type="button" className="button todo" onClick={() => poner(method, (full / 100).toFixed(2).replace(".", ","))}>
            Todo: {currency === "USD" ? formatUsd(full) : formatBs(full)}
          </button>
        )}
        {cents && usable ? (
          <span className="muted">= {currency === "USD" ? formatBs(bsFromUsd(cents, usable)) : formatUsd(usdFromBs(cents, usable))}</span>
        ) : null}
      </div>
      <label>Referencia (opcional) <input name="reference" autoComplete="off" placeholder="Últimos dígitos del pago móvil…" /></label>
    </>
  );
}
