"use client";

import { useState } from "react";

/** Tipo y número de documento. Con pasaporte el teclado es el normal: muchos llevan letras. */
export default function DocumentoFields({ tipo = "V", numero = "" }: { tipo?: string; numero?: string }) {
  const [elegido, setElegido] = useState(tipo);
  return (
    <div className="row">
      <label className="narrow">Documento
        <select name="id_type" defaultValue={tipo} onChange={(e) => setElegido(e.target.value)}>
          <option value="V">V</option>
          <option value="E">E</option>
          <option value="P">Pasaporte</option>
        </select>
      </label>
      <label>Número
        <input name="id_number" defaultValue={numero} inputMode={elegido === "P" ? "text" : "numeric"} autoCapitalize={elegido === "P" ? "characters" : undefined} autoComplete="off" />
      </label>
    </div>
  );
}
