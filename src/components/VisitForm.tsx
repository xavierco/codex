"use client";

import { useState } from "react";
import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import MedicoSelect from "@/components/MedicoSelect";
import type { Medico } from "@/lib/doctors";
import { PROCEDURES } from "@/lib/catalog";

const FIELDS = [
  ["reason", "Motivo de la consulta", 1],
  ["findings", "Hallazgos", 3],
  ["diagnosis", "Diagnóstico", 2],
  ["treatment", "Tratamiento realizado", 4],
  ["indications", "Indicaciones al paciente", 3],
  ["next_step", "Próximo paso", 1],
] as const;

type Values = Record<(typeof FIELDS)[number][0], string>;

export default function VisitForm({ action, reason, medicos, medico }: { action: (s: FormState, f: FormData) => Promise<FormState>; reason: string; medicos: Medico[]; medico: string | null }) {
  // Controlado: React vacía el formulario tras un intento fallido y no debe volver al médico propuesto.
  const [elegido, setElegido] = useState(medico);
  const [values, setValues] = useState<Values>({ reason, findings: "", diagnosis: "", treatment: "", indications: "", next_step: "" });

  // La plantilla completa lo vacío y suma al final; nunca borra lo ya escrito.
  function apply(template: (typeof PROCEDURES)[number]) {
    const join = (old: string, extra: string) => (!extra || old.includes(extra) ? old : old ? `${old}\n${extra}` : extra);
    setValues((v) => ({
      ...v,
      reason: v.reason || template.reason,
      treatment: join(v.treatment, template.treatment),
      indications: join(v.indications, template.indications),
    }));
  }

  return (
    <ActionForm action={action} submit="Guardar en la historia" confirm="Una vez guardada no se puede editar, solo agregar notas. ¿Guardar?">
      <MedicoSelect key={elegido} opciones={medicos} actual={elegido} onChange={setElegido} />
      <div className="actions" role="group" aria-label="Plantillas">
        {PROCEDURES.map((p) => <button type="button" key={p.label} className="button chip" onClick={() => apply(p)}>{p.label}</button>)}
      </div>
      {FIELDS.map(([name, label, rows]) => (
        <label key={name}>{label}
          <textarea name={name} rows={rows} value={values[name]} required={name === "reason"}
            onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))} />
        </label>
      ))}
    </ActionForm>
  );
}
