"use client";

import { useContext, useId, useRef, useState, type InvalidEvent } from "react";
import { Errores } from "@/components/Campo";
import { CORREO_MALO, correoValido, movilTitular, PREFIJOS, TELEFONO_MALO } from "@/lib/contacto";

/** La validez nativa impide enviar; el motivo va bajo el campo, como en las contraseñas. */
function useAviso(motivo: (valor: string) => string) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  function revisar(mostrar: boolean) {
    const mal = motivo(ref.current?.value.trim() ?? "");
    ref.current?.setCustomValidity(mal);
    setError(mostrar ? mal : "");
  }
  function alFallar(e: InvalidEvent<HTMLInputElement>) {
    e.preventDefault(); // sin la burbuja del navegador
    revisar(true);
    if (e.currentTarget.form?.querySelector("input:invalid, select:invalid, textarea:invalid") === e.currentTarget) e.currentTarget.focus();
  }
  const campo = {
    ref,
    "data-aviso": "",
    onInvalid: alFallar,
    onInput: () => revisar(false),
    onBlur: () => revisar(Boolean(ref.current?.value)),
    "aria-invalid": error ? true : undefined,
  };
  return { campo, error, revisar };
}

/** `propio`: es el dato de quien escribe (deja que el navegador lo rellene). */
type Extra = { etiqueta?: string; propio?: boolean };

export function PhoneField({ prefijo = "58", numero = "", required = true, etiqueta = "Tu teléfono móvil", propio = true }: { prefijo?: string; numero?: string; required?: boolean } & Extra) {
  const id = useId();
  const servidor = useContext(Errores).phone;
  const pais = useRef<HTMLSelectElement>(null);
  const { campo, error, revisar } = useAviso((v) => (v ? (movilTitular(pais.current?.value ?? prefijo, v) ? "" : TELEFONO_MALO) : required ? (propio ? "Escribe tu teléfono móvil." : "Escriba el teléfono móvil.") : ""));
  return (
    <div className="campo-clave">
      <label htmlFor={id}>{etiqueta}</label>
      <div className="telefono">
        <select ref={pais} name="phone_prefix" aria-label="Prefijo del país" defaultValue={prefijo} onChange={() => revisar(false)}>
          {PREFIJOS.map(([valor, nombre]) => <option key={valor} value={valor}>{nombre}</option>)}
        </select>
        <input id={id} name="phone" type="tel" autoComplete={propio ? "tel-national" : "off"} placeholder="0414-1234567" defaultValue={numero} required={required} {...campo} />
      </div>
      <span className="aviso-campo mal" aria-live="polite">{error || servidor}</span>
    </div>
  );
}

export function EmailField({ etiqueta = "Correo de recuperación", propio = true, valor = "" }: { valor?: string } & Extra) {
  const servidor = useContext(Errores).email;
  const { campo, error } = useAviso((v) => (v ? (correoValido(v) ? "" : CORREO_MALO) : propio ? "Escribe tu correo." : "Escriba el correo."));
  return (
    <div className="campo-clave">
      <label>{etiqueta} <input name="email" type="email" autoCapitalize="none" autoComplete={propio ? "email" : "off"} defaultValue={valor} required {...campo} /></label>
      <span className="aviso-campo mal" aria-live="polite">{error || servidor}</span>
    </div>
  );
}
