"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

/** Errores que devuelve el servidor, por nombre de campo. */
export const Errores = createContext<Record<string, string>>({});

/** Campo con su error debajo: el del navegador si falta, o el del servidor. El control lleva data-aviso. */
export default function Campo({ nombre, vacio, className = "", children }: { nombre: string; vacio: string; className?: string; children: ReactNode }) {
  const servidor = useContext(Errores)[nombre];
  const [falta, setFalta] = useState(false);
  return (
    <div
      className={`campo-clave ${className}`}
      onInvalidCapture={(e) => {
        e.preventDefault(); // sin la burbuja del navegador
        setFalta(true);
        const campo = e.target as HTMLInputElement;
        if (campo.form?.querySelector("input:invalid, select:invalid, textarea:invalid") === campo) campo.focus();
      }}
      onInput={() => setFalta(false)}
    >
      {children}
      <span className="aviso-campo mal" aria-live="polite">{falta ? vacio : servidor}</span>
    </div>
  );
}
