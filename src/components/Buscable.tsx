"use client";

import { Fragment, ReactNode, useState } from "react";
import { filtrar } from "@/lib/lista-precios";

type Props = { items: { id: string; texto: string; nodo: ReactNode }[]; label?: string; limpiarAlElegir?: boolean };

/** Lista de precios. Con muchos tratamientos añade un buscador y la deja en un recuadro con su propio desplazamiento. */
export default function Buscable({ items, label, limpiarAlElegir }: Props) {
  const [busca, setBusca] = useState("");
  const muchos = items.length > 6; // los que caben en el recuadro
  const visibles = filtrar(items, busca);
  return (
    <>
      {muchos && (
        // Intro no envía el formulario que la contenga (el del cobro).
        <input type="search" aria-label="Buscar tratamiento" placeholder="Buscar tratamiento" value={busca}
          onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      )}
      {/* El alto es fijo: al buscar, lo que está debajo no se mueve. */}
      <div className={muchos ? "precios larga" : "precios"} role={label ? "group" : undefined} aria-label={label}
        onClick={limpiarAlElegir ? (e) => { if ((e.target as Element).closest("button")) setBusca(""); } : undefined}>
        {visibles.map((i) => <Fragment key={i.id}>{i.nodo}</Fragment>)}
        {muchos && !visibles.length && <p className="precio muted small">No hay tratamientos con ese nombre.</p>}
      </div>
    </>
  );
}
