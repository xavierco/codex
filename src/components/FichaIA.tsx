"use client";

import { useRef, useState } from "react";
import { anexarPlantilla } from "@/lib/whatsapp/plantilla-faq";

const MAX = 8000;

export default function FichaIA({ valor }: { valor: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [aviso, setAviso] = useState("");
  function cargar() {
    const area = ref.current!;
    if (area.value.trim() && !window.confirm("Ya hay texto en la ficha. ¿Agregar la plantilla al final? Lo que escribió no se borra.")) return;
    const texto = anexarPlantilla(area.value, MAX);
    if (texto === null) return setAviso("La plantilla no cabe: acorte primero el texto de la ficha.");
    area.value = texto;
    setAviso("Plantilla cargada. Revísela, ajústela y toque «Guardar asistente».");
  }
  return (
    <>
      <label>Ficha de conocimiento del consultorio
        <textarea ref={ref} name="ai_knowledge_base" rows={10} maxLength={MAX} defaultValue={valor}
          placeholder={"Servicios: limpieza, resinas, ortodoncia…\nPrecios referenciales: consulta $…\nHorarios: lunes a viernes 8:00–12:00 y 14:00–18:00\nSedes: …\nFormas de pago: efectivo, pago móvil, Zelle…\nIndicaciones: llegar 10 minutos antes…"} />
      </label>
      <button type="button" className="button" onClick={cargar}>Cargar plantilla sugerida</button>
      {aviso && <p className="muted small" role="status">{aviso}</p>}
    </>
  );
}
