"use client";

import { useState } from "react";
import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import Buscable from "@/components/Buscable";
import CampoTasa from "@/components/CampoTasa";
import MedicoSelect from "@/components/MedicoSelect";
import type { Medico } from "@/lib/doctors";
import { agregar, Line, lineaVacia, quitar, textoGuardar, totalCents, veces } from "@/lib/lista-precios";
import PaymentFields from "@/components/PaymentFields";
import { bsFromUsd, formatBs, formatUsd, METHODS, parseCents, parseRate } from "@/lib/money";
import type { TasaDia } from "@/lib/rates";

type Props = {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  patientId: string;
  today: string;
  tasa: TasaDia;
  services: { id: string; name: string; price_usd_cents: number }[];
  bill: { name: string; id: string; address: string };
  medicos: Medico[];
  medico: string | null;
  sedes?: { id: string; name: string }[];
};

export default function ChargeForm({ action, patientId, today, tasa, services, bill, medicos, medico, sedes }: Props) {
  const [elegido, setElegido] = useState(medico);
  const [lines, setLines] = useState(lineaVacia);
  const [aviso, setAviso] = useState("");
  const [rate, setRate] = useState(tasa.valor);
  const [pago, setPago] = useState({ method: METHODS[0].key, amount: "" });
  const usable = rate ? parseRate(rate) : null;
  const total = totalCents(lines);
  const totalBs = usable ? lines.reduce((sum, l) => sum + bsFromUsd(parseCents(l.usd) ?? 0, usable), 0) : null;

  const change = (key: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = (name = "", usd = "") => setLines((all) => agregar(all, name, usd));
  const elegir = (name: string, cents: number) => {
    add(name, (cents / 100).toFixed(2).replace(".", ","));
    const van = veces(lines, name) + 1;
    setAviso(van > 1 ? `${name} agregado. Van ${van}.` : `${name} agregado.`);
  };

  return (
    <ActionForm action={action} submit={textoGuardar(lines, pago, rate)} idempotent>
      <input type="hidden" name="patient_id" value={patientId} />
      <MedicoSelect key={elegido} opciones={medicos} actual={elegido} onChange={setElegido} />
      {services.length > 0 && (
        <Buscable label="Lista de precios" limpiarAlElegir items={services.map((s) => {
          const n = veces(lines, s.name);
          return {
            id: s.id,
            texto: s.name,
            nodo: (
              <button type="button" className={n ? "precio puesto" : "precio"} onClick={() => elegir(s.name, s.price_usd_cents)}>
                <span className="nombre">{s.name}</span>
                {n > 0 && <span className="marca"><span aria-hidden="true">{n > 1 ? `✓ ×${n}` : "✓"}</span><span className="visually-hidden">{n > 1 ? `agregado ${n} veces` : "agregado"}</span></span>}
                <span className="cifra">{formatUsd(s.price_usd_cents)}</span>
              </button>
            ),
          };
        })} />
      )}
      <p className="visually-hidden" role="status">{aviso}</p>
      {lines.map((line) => (
        <div className="row concepto" key={line.key}>
          <label>Concepto <input name="item_name" value={line.name} onChange={(e) => change(line.key, { name: e.target.value })} /></label>
          <label className="narrow">USD <input name="item_usd" inputMode="decimal" value={line.usd} onChange={(e) => change(line.key, { usd: e.target.value })} /></label>
          {(lines.length > 1 || line.name || line.usd) && (
            <button type="button" className="button ghost" aria-label={`Quitar ${line.name || "concepto"}`}
              onClick={() => { setLines((all) => quitar(all, line.key)); setAviso(`${line.name || "Concepto"} quitado.`); }}>Quitar</button>
          )}
        </div>
      ))}
      <button type="button" className="button ghost" onClick={() => add()}>+ Otro concepto</button>
      <div className="row">
        <label>Fecha <input type="date" name="date" defaultValue={today} max={today} required /></label>
        <CampoTasa inicial={tasa} etiqueta="Tasa BCV (Bs. por USD)" requerido onValor={setRate} />
      </div>
      <p className="total">Total: {formatUsd(total)}{totalBs !== null ? ` · ${formatBs(totalBs)}` : ""}</p>
      <fieldset>
        <legend>Pago recibido ahora</legend>
        <PaymentFields balance={total} rate={rate} optional onPago={setPago} sedes={sedes} />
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
