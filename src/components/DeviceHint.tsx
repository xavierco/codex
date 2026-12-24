"use client";

import { useState } from "react";
import { forgetDeviceAction } from "@/app/email-actions";

/** Pista armada en el servidor para este equipo, con la salida «No es mi cuenta». */
export default function DeviceHint({ texto }: { texto: string }) {
  const [oculta, setOculta] = useState(false);
  if (oculta) return null;
  return (
    <div className="notice warn pista">
      <p>{texto}</p>
      <button
        type="button"
        className="button ghost"
        onClick={async () => {
          await forgetDeviceAction();
          setOculta(true);
        }}
      >
        No es mi cuenta
      </button>
    </div>
  );
}
