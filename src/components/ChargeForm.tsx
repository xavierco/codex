"use client";

import { useState } from "react";
import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import PaymentFields from "@/components/PaymentFields";
import { bsFromUsd, formatBs, formatUsd, parseCents, parseRate } from "@/lib/money";

type Props = {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  patientId: string;
  today: string;
  savedRate: string;
  services: { id: string; name: string; price_usd_cents: number }[];
  bill: { name: string; id: string; address: string };
};

type Line = { key: number; name: string; usd: string };

export default function ChargeForm({ action, patientId, today, savedRate, services, bill }: Props) {
  const [lines, setLines] = useState<Line[]>([{ key: 0, name: "", usd: "" }]);
  const [rate, setRate] = useState(savedRate);
  const usable = rate ? parseRate(rate) : null;
  const total = lines.reduce((sum, l) => sum + (parseCents(l.usd) ?? 0), 0);
  const totalBs = usable ? lines.reduce((sum, l) => sum + bsFromUsd(parseCents(l.usd) ?? 0, usable), 0) : null;

  const change = (key: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = (name = "", usd = "") =>
    setLines((all) => {
      const next = { key: Math.max(0, ...all.map((l) => l.key)) + 1, name, usd };
      // La primera línea vacía se rellena en vez de dejarla suelta.
      return all.length === 1 && !all[0].name && !all[0].usd ? [next] : [...all, next];
    });

  return (
    <ActionForm action={action} submit="Guardar cobro">
      <input type="hidden" name="patient_id" value={patientId} />
      {services.length > 0 && (
        <div className="actions" role="group" aria-label="Lista de precios">
          {services.map((s) => (
            <button type="button" key={s.id} className="button chip" onClick={() => add(s.name, (s.price_usd_cents / 100).toFixed(2).replace(".", ","))}>
              {s.name} · {formatUsd(s.price_usd_cents)}
            </button>
          ))}
        </div>
      )}
      {lines.map((line) => (
        <div className="row" key={line.key}>
          <label>Concepto <input name="item_name" value={line.name} onChange={(e) => change(line.key, { name: e.target.value })} /></label>
          <label className="narrow">USD <input name="item_usd" inputMode="decimal" value={line.usd} onChange={(e) => change(line.key, { usd: e.target.value })} /></label>
        </div>
      ))}
      <button type="button" className="button ghost" onClick={() => add()}>+ Otro concepto</button>
      <div className="row">
        <label>Fecha <input type="date" name="date" defaultValue={today} max={today} required /></label>
        <label>Tasa BCV (Bs. por USD) <input name="rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} required /></label>
      </div>
      <p className="total">Total: {formatUsd(total)}{totalBs !== null ? ` · ${formatBs(totalBs)}` : ""}</p>
      <fieldset>
        <legend>Pago recibido ahora</legend>
        <PaymentFields balance={total} rate={rate} optional />
      </fieldset>
      <details>
        <summary>Facturar a: {bill.name}</summary>
        <label>Nombre o razón social <input name="bill_name" defaultValue={bill.name} /></label>
        <label>Cédula o RIF <input name="bill_id" defaultValue={bill.id} /></label>
        <label>Dirección <input name="bill_address" defaultValue={bill.address} /></label>
      </details>
    </ActionForm>
  );
}
