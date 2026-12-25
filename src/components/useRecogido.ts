"use client";

import { useEffect, useState } from "react";

const REPOSO_MS = 4000;

/**
 * En el teléfono el botón de soporte se recoge como pestaña al bajar por la página o tras unos segundos sin usarlo,
 * y vuelve entero al subir o al llegar al final. Solo pone la clase: en computadora el CSS no la mira.
 */
export function useRecogido(activo: boolean, ruta: string): boolean {
  const [recogido, setRecogido] = useState(false);

  useEffect(() => {
    if (!activo) return;
    let espera = 0, cuadro = 0, y = window.scrollY;
    // «Llegar al final» es haber bajado: en una página que no se desplaza también se recoge.
    const alFinal = () => window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 8;
    const entero = () => {
      window.clearTimeout(espera);
      setRecogido(false);
      if (!alFinal()) espera = window.setTimeout(() => setRecogido(true), REPOSO_MS);
    };
    const mover = () => {
      cuadro ||= requestAnimationFrame(() => {
        cuadro = 0;
        const paso = window.scrollY - y, final = alFinal();
        if (Math.abs(paso) < 8 && !final) return;
        y = window.scrollY;
        if (paso < 0 || final) return entero();
        window.clearTimeout(espera);
        setRecogido(true);
      });
    };
    entero();
    window.addEventListener("scroll", mover, { passive: true });
    return () => {
      window.clearTimeout(espera);
      cancelAnimationFrame(cuadro);
      window.removeEventListener("scroll", mover);
      setRecogido(false);
    };
  }, [activo, ruta]);

  return recogido;
}
