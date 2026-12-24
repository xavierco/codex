"use client";

import { unstable_isUnrecognizedActionError, usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const EVENTO = "citadent:version";
const CADA_MS = 5 * 60_000;
export const MSG_VERSION = "Hay una versión nueva de Citadent y esto no se envió. Copia lo que escribiste si lo necesitas y pulsa «Actualizar».";

/** ¿El fallo es porque la pantalla es de antes de actualizar? Si lo es, se enciende el aviso. */
export function esVersionVieja(error: unknown): boolean {
  if (!unstable_isUnrecognizedActionError(error)) return false;
  window.dispatchEvent(new Event(EVENTO));
  return true;
}

/**
 * Nota que la aplicación se actualizó. Se recarga sola si en esta pantalla no se ha escrito ni tocado nada; si no,
 * avisa y espera a que la persona pulse «Actualizar».
 */
export default function VersionNueva({ v }: { v: string }) {
  const [hay, setHay] = useState(false);
  const tocado = useRef(false);
  const path = usePathname();

  useEffect(() => {
    tocado.current = false;
  }, [path]);

  useEffect(() => {
    const tocar = (e: Event) => {
      const t = e.target as Element;
      if (t.closest?.(".version-nueva") || (e.type === "click" && !t.closest?.("button, summary"))) return;
      tocado.current = true;
    };
    async function mirar() {
      if (v === "dev" || document.visibilityState !== "visible") return;
      const r = await fetch("/api/version", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (!r?.v || r.v === v) return;
      // Una sola recarga automática por versión: nunca en bucle.
      let ya = true;
      try {
        ya = sessionStorage.getItem("citadent:recargado") === r.v;
        if (!tocado.current && !ya) sessionStorage.setItem("citadent:recargado", r.v);
      } catch {}
      if (!tocado.current && !ya) location.reload();
      else setHay(true);
    }
    const fallo = () => setHay(true);
    const suelto = (e: PromiseRejectionEvent) => void esVersionVieja(e.reason);
    for (const tipo of ["input", "change", "click"]) document.addEventListener(tipo, tocar, true);
    document.addEventListener("visibilitychange", mirar);
    window.addEventListener(EVENTO, fallo);
    window.addEventListener("unhandledrejection", suelto);
    const reloj = setInterval(mirar, CADA_MS);
    void mirar();
    return () => {
      for (const tipo of ["input", "change", "click"]) document.removeEventListener(tipo, tocar, true);
      document.removeEventListener("visibilitychange", mirar);
      window.removeEventListener(EVENTO, fallo);
      window.removeEventListener("unhandledrejection", suelto);
      clearInterval(reloj);
    };
  }, [v]);

  if (!hay) return null;
  return (
    <div className="version-nueva" role="alert">
      <span>Hay una versión nueva de Citadent</span>
      <button type="button" className="button primary" onClick={() => location.reload()}>Actualizar</button>
    </div>
  );
}
