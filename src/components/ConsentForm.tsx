"use client";

import { PointerEvent, useRef, useState } from "react";
import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { CONSENT_TEMPLATES } from "@/lib/catalog";

type Props = {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  signerName: string;
  signerId: string;
  minor: boolean;
};

export default function ConsentForm({ action, signerName, signerId, minor }: Props) {
  const [template, setTemplate] = useState(CONSENT_TEMPLATES[0]);
  const [body, setBody] = useState(CONSENT_TEMPLATES[0].body);
  const [signature, setSignature] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  function position(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return [((event.clientX - box.left) * event.currentTarget.width) / box.width, ((event.clientY - box.top) * event.currentTarget.height) / box.height] as const;
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    const context = event.currentTarget.getContext("2d")!;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    context.lineWidth = 2.5;
    context.lineCap = "round";
    context.strokeStyle = "#111827";
    context.beginPath();
    context.moveTo(...position(event));
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const context = event.currentTarget.getContext("2d")!;
    context.lineTo(...position(event));
    context.stroke();
  }

  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    setSignature(canvas.current!.toDataURL("image/png"));
  }

  function clear() {
    canvas.current!.getContext("2d")!.clearRect(0, 0, canvas.current!.width, canvas.current!.height);
    setSignature("");
  }

  return (
    <ActionForm action={action} onOk={clear} submit="Guardar firma" confirm="El consentimiento firmado no se puede cambiar. ¿Guardar?">
      <label>Tipo
        <select value={template.key} onChange={(e) => {
          const next = CONSENT_TEMPLATES.find((t) => t.key === e.target.value)!;
          setTemplate(next);
          setBody(next.body);
          clear();
        }}>
          {CONSENT_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.title}</option>)}
        </select>
      </label>
      <input type="hidden" name="title" value={template.title} />
      <label>Texto que se firma
        <textarea name="body" rows={7} value={body} onChange={(e) => { setBody(e.target.value); clear(); }} required />
      </label>
      <label>Firma como
        <select name="relationship" defaultValue={minor ? "representante" : "paciente"}>
          <option value="paciente">Paciente</option>
          <option value="representante">Representante</option>
        </select>
      </label>
      <div className="row">
        <label>Nombre de quien firma <input name="signer_name" defaultValue={signerName} required /></label>
        <label>Cédula <input name="signer_id" defaultValue={signerId} required /></label>
      </div>
      <div>
        <p>Firme dentro del recuadro</p>
        <canvas ref={canvas} width={600} height={200} className="signature" aria-label="Recuadro de firma"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <button type="button" className="button ghost" onClick={clear}>Borrar firma</button>
      </div>
      <input type="hidden" name="signature" value={signature} />
    </ActionForm>
  );
}
