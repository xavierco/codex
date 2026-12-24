"use client";

import { useState } from "react";

/** Una hoja a lo ancho de la pantalla; al tocarla se amplía y se recorre con el dedo. También vale el pellizco. */
export default function Hoja({ src, titulo }: { src: string; titulo: string }) {
  const [ampliada, setAmpliada] = useState(false);
  return (
    <div className="hoja">
      <button type="button" onClick={() => setAmpliada(!ampliada)} aria-label={ampliada ? `Reducir ${titulo}` : `Ampliar ${titulo}`} aria-pressed={ampliada}>
        {/* Imagen privada servida con sesión: no pasa por el optimizador de Next. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={titulo} loading="lazy" style={ampliada ? { width: "250%" } : undefined} />
      </button>
    </div>
  );
}
