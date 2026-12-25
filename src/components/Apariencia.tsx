"use client";

import { useState } from "react";
import { setTemaAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { type Tema, temaInfo, TEMAS } from "@/lib/temas";

/** Siete tarjetas, vista previa de la elegida y Guardar. Las imágenes van en temas.css y solo se piden aquí. */
export default function Apariencia({ actual }: { actual: Tema }) {
  const [elegido, setElegido] = useState<Tema>(actual);
  return (
    <ActionForm action={setTemaAction} submit="Guardar apariencia">
      <div className="temas" role="radiogroup" aria-label="Tema">
        {TEMAS.map((t) => (
          <label key={t.id} className="tema-opcion">
            <input type="radio" name="tema" value={t.id} checked={elegido === t.id} onChange={() => setElegido(t.id)} />
            <span className="tema-mini" data-vista={t.id} aria-hidden="true" />
            <span>{t.nombre}{t.id === actual ? " · en uso" : ""}</span>
          </label>
        ))}
      </div>
      <div className="tema-vista" data-vista={elegido} role="img" aria-label={`Vista previa de la Agenda con el tema ${temaInfo(elegido).nombre}`} />
    </ActionForm>
  );
}
