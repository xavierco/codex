"use client";

import { useState } from "react";
import { darTemporalAction, type FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import CopyButton from "@/components/CopyButton";

/** «Dar contraseña temporal»: la clave se ve una sola vez, aquí. */
export default function ClaveTemporal({ id, nombre }: { id: string; nombre: string }) {
  const [dada, setDada] = useState<FormState>();
  return (
    <details>
      <summary>Dar contraseña temporal</summary>
      {dada?.clave ? (
        <div className="stack" role="status">
          <p>Entréguesela solo a <strong>{nombre}</strong>. Sirve una vez y vence en 24 horas.</p>
          <CopyButton text={dada.clave} boton="Copiar" etiqueta="Clave temporal" />
          <p className="muted small">{dada.ok} La clave no se vuelve a mostrar.</p>
        </div>
      ) : (
        <ActionForm
          action={darTemporalAction.bind(null, id)}
          submit="Dar contraseña temporal"
          buttonClass="button"
          onOk={setDada}
          confirm={`¿Dar una contraseña temporal a ${nombre}?\n\nSu contraseña deja de servir y se cierran sus sesiones. Lo que se haga con su cuenta queda a su nombre, también en la historia clínica: entréguela solo a esa persona. Se le avisará y queda registrado quién la dio.`}
        >
          <p className="muted small">Para cuando no le llega el correo o no puede entrar.</p>
        </ActionForm>
      )}
    </details>
  );
}
