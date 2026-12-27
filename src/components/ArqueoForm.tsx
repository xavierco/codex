"use client";

import { useState } from "react";
import { cerrarCajaAction } from "@/app/arqueo-actions";
import ActionForm from "@/components/ActionForm";
import { textoDiferencia } from "@/lib/arqueo-calculo";
import { type Currency, formatMoney, parseCents } from "@/lib/money";

type Renglon = { method: string; label: string; currency: Currency; expected: number };

export default function ArqueoForm({ dia, sede, renglones, otros }: { dia: string; sede: string; renglones: Renglon[]; otros: Renglon[] }) {
  const [contado, setContado] = useState<Record<string, string>>({});
  const campo = (r: Renglon) => {
    const typed = contado[r.method] ?? "";
    const cents = parseCents(typed);
    return (
      <div key={r.method}>
        <label>{r.label} · esperado {formatMoney(r.expected, r.currency)}
          <input name={`contado_${r.method}`} inputMode="decimal" autoComplete="off" placeholder="Contado" required={r.expected > 0}
            value={typed} onChange={(e) => setContado((c) => ({ ...c, [r.method]: e.target.value }))} />
        </label>
        {cents !== null && <p className="muted small" role="status">{textoDiferencia(cents - r.expected, r.currency)}</p>}
      </div>
    );
  };

  return (
    <ActionForm action={cerrarCajaAction} submit="Guardar cierre" confirm="El cierre queda en el historial y no se modifica. ¿Guardar?" idempotent>
      <input type="hidden" name="dia" value={dia} />
      <input type="hidden" name="sede" value={sede} />
      {renglones.map(campo)}
      {otros.length > 0 && (
        <details>
          <summary className="muted small">Otras formas de pago</summary>
          <div className="stack">{otros.map(campo)}</div>
        </details>
      )}
      <label>Notas <textarea name="notas" rows={2} maxLength={500} /></label>
    </ActionForm>
  );
}
