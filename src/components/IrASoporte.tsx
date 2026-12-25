"use client";

import { useEffect } from "react";

const CLAVE = "citadent:abrir-soporte";

/** ¿Venía de un correo de soporte? Se responde una sola vez y la dirección queda limpia. */
export function quiereSoporte(): boolean {
  try {
    const si = location.hash === "#soporte" || sessionStorage.getItem(CLAVE) === "1";
    sessionStorage.removeItem(CLAVE);
    if (location.hash === "#soporte") history.replaceState(history.state, "", location.pathname + location.search);
    return si;
  } catch {
    return location.hash === "#soporte";
  }
}

/** En el ingreso: recuerda que venía a ver su solicitud. */
export default function IrASoporte() {
  useEffect(() => {
    try {
      if (location.hash === "#soporte") sessionStorage.setItem(CLAVE, "1");
    } catch {}
  }, []);
  return null;
}
