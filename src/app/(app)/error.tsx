"use client";

import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect } from "react";

/** Una pantalla que falla deja su código a la mano: el chat de soporte lo adjunta a la solicitud. Nunca el mensaje. */
export default function ErrorDePantalla({ error }: { error: Error & { digest?: string }; reset?: () => void }) {
  const codigo = String(error.digest ?? error.name).slice(0, 40);
  const vieja = unstable_isUnrecognizedActionError(error);
  useEffect(() => {
    try {
      sessionStorage.setItem("citadent:ultimo-error", codigo);
    } catch {
      // Sin almacenamiento: el usuario ve el código igual.
    }
    // Al registro de fallas: la ruta y el código, nunca el mensaje.
    void fetch("/api/soporte/falla", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ruta: location.pathname, codigo: vieja ? "VersionViejaError" : codigo }),
    }).catch(() => {});
  }, [codigo, vieja]);
  return (
    <section className="card">
      <h2>{vieja ? "Hay una versión nueva de Citadent" : "Algo falló en esta pantalla"}</h2>
      <p className="notice error" role="alert">
        {vieja ? "Lo último no se envió porque esta pantalla es de antes de actualizar. Pulsa «Actualizar»." : `Código de error: ${codigo}. Pulsa «Reintentar»; si sigue igual, escribe en «Soporte 24/7».`}
      </p>
      {/* Se vuelve a pedir la página al servidor: repintar la de antes dejaría los datos viejos. */}
      <button type="button" className="button primary" onClick={() => location.reload()}>
        {vieja ? "Actualizar" : "Reintentar"}
      </button>
    </section>
  );
}
