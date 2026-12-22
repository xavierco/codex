"use client";

import { useState } from "react";
import { bsFromUsd, formatBs, formatUsd, METHODS, methodOf, parseCents, parseRate, usdFromBs } from "@/lib/money";

/** Forma de pago y monto, mostrando a cuánto equivale en la otra moneda. */
export default function PaymentFields({ balance, rate, optional }: { balance: number; rate: string; optional?: boolean }) {
  const [method, setMethod] = useState(METHODS[0].key);
  const [amount, setAmount] = useState("");
  const currency = methodOf(method)!.currency;
  const usable = rate ? parseRate(rate) : null;
  const cents = parseCents(amount);
  const full = currency === "USD" ? balance : usable ? bsFromUsd(balance, usable) : 0;

  return (
    <>
      <div className="row">
        <label>Forma de pago
          <select name="method" value={method} onChange={(e) => { setMethod(e.target.value); setAmount(""); }}>
            {METHODS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </label>
        <label>Monto en {currency === "USD" ? "USD" : "Bs."}{optional ? " (vacío: queda por cobrar)" : ""}
          <input name="amount" value={amount} inputMode="decimal" autoComplete="off" required={!optional} onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
      <div className="actions">
        {full > 0 && (
          <button type="button" className="button chip" onClick={() => setAmount((full / 100).toFixed(2).replace(".", ","))}>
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
