"use client";

import { useEffect, useRef, useState } from "react";
import { tasaDelDiaAction } from "@/app/money-actions";
import { esVersionVieja } from "@/components/VersionNueva";
import type { TasaDia } from "@/lib/rates";

/**
 * La tasa de un cobro, pago o gasto. Sigue a la fecha del formulario (campo «date») sin pisar lo escrito a mano. Si no
 * hay tasa para ese día lo dice, y la publicada con fecha posterior solo se usa si la persona la elige.
 */
export default function CampoTasa({ inicial, etiqueta, requerido, onValor }: { inicial: TasaDia; etiqueta: string; requerido?: boolean; onValor?: (valor: string) => void }) {
  const [dia, setDia] = useState(inicial);
  const [valor, setValor] = useState(inicial.valor);
  const aMano = useRef(false);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const form = caja.current!.closest("form")!;
    let pedido = 0;
    const cambiarDia = async (e: Event) => {
      const campo = e.target as HTMLInputElement;
      if (campo.name !== "date" || !campo.value) return;
      const mio = ++pedido;
      const nuevo = await tasaDelDiaAction(campo.value).catch((e) => void esVersionVieja(e));
      if (!nuevo || mio !== pedido) return;
      setDia(nuevo);
      if (!aMano.current) setValor(nuevo.valor);
    };
    form.addEventListener("change", cambiarDia);
    return () => form.removeEventListener("change", cambiarDia);
  }, []);

  useEffect(() => onValor?.(valor), [valor, onValor]);

  return (
    <div ref={caja} className="stack campo-tasa">
      <label>
        {etiqueta}
        <input
          name="rate"
          inputMode="decimal"
          value={valor}
          required={requerido}
          onChange={(e) => {
            aMano.current = e.target.value !== "";
            setValor(e.target.value);
          }}
        />
      </label>
      {!valor && dia.aviso && (
        <>
          <p className="notice warn small" role="status">{dia.aviso}</p>
          {dia.siguiente && <button type="button" className="button" onClick={() => setValor(dia.siguiente)}>Usar esta</button>}
        </>
      )}
    </div>
  );
}
