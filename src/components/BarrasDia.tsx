"use client";

import { useEffect, useRef, useState } from "react";
import type { Barra } from "@/lib/reportes";

/** Barras de cobros por día: al tocar una se ve el detalle. Si no caben, se desliza y abre en lo más reciente. */
export default function BarrasDia({ barras }: { barras: Barra[] }) {
  const [elegida, setElegida] = useState<number | null>(null);
  const [desliza, setDesliza] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const d = caja.current!;
    d.scrollLeft = d.scrollWidth;
    setDesliza(d.scrollWidth > d.clientWidth + 2);
    setElegida(null);
  }, [barras]);
  const b = elegida === null ? null : barras[elegida];
  return (
    <>
      <div className="rep-dias" ref={caja}>
        {barras.map((x, i) => (
          <button type="button" key={x.titulo} className={x.marca ? "marca" : ""} aria-pressed={elegida === i} aria-label={`${x.titulo}: ${x.valor ? `USD ${x.valor}` : "sin cobros"}`} onClick={() => setElegida(i)}>
            <span className="v">{x.valor}</span>
            <span className="col"><i style={{ height: `${x.alto}%` }} /></span>
            <span className="d">{x.arriba}<br />{x.abajo}</span>
          </button>
        ))}
      </div>
      {desliza && <p className="muted small no-print">Deslice para ver los días anteriores.</p>}
      {b && <p className="rep-detalle" role="status"><strong>{b.titulo}</strong>: {b.detalle}</p>}
    </>
  );
}
