"use client";

import { useEffect, useId, useRef, useState, type InvalidEvent } from "react";
import PasswordInput from "@/components/PasswordInput";

const MIN = 8;

type Estado = { salioA: boolean; salioB: boolean; intento: boolean; obligatoria: boolean };

/** Qué decir bajo cada campo. Mientras se escribe el principio de la repetición no se molesta. */
export function avisosClave(a: string, b: string, { salioA, salioB, intento, obligatoria }: Estado) {
  let primera = "";
  if (a !== "" && a.length < MIN && (salioA || b !== "" || intento)) primera = `Debe tener al menos ${MIN} caracteres.`;
  else if (a === "" && intento && obligatoria) primera = "Escribe la contraseña.";
  let segunda = "";
  if (b !== "" && a !== b && (salioB || intento || (b.length >= 3 && !a.startsWith(b)))) segunda = "Las contraseñas no coinciden.";
  else if (b === "" && intento && (obligatoria || a !== "")) segunda = "Repite la contraseña.";
  return { primera, segunda, coinciden: a.length >= MIN && a === b };
}

type Props = { label?: string; repeatLabel?: string; required?: boolean };

/** Contraseña nueva y su repetición, en todos los formularios. El servidor vuelve a comprobarlo todo. */
export default function NewPasswordFields({ label = "Contraseña nueva (mínimo 8)", repeatLabel = "Repite la nueva", required = true }: Props) {
  const idA = useId();
  const idB = useId();
  const refA = useRef<HTMLInputElement>(null);
  const refB = useRef<HTMLInputElement>(null);
  const [[a, b], setValores] = useState(["", ""]);
  const [visto, setVisto] = useState({ salioA: false, salioB: false, intento: false });
  const { primera, segunda, coinciden } = avisosClave(a, b, { ...visto, obligatoria: required });

  /** La validez nativa impide enviar; el motivo lo pintamos nosotros. */
  function revisar() {
    const va = refA.current?.value ?? "";
    const vb = refB.current?.value ?? "";
    refA.current?.setCustomValidity(va !== "" && va.length < MIN ? "corta" : "");
    refB.current?.setCustomValidity(va !== vb ? "distintas" : "");
    setValores([va, vb]);
  }

  /** Si está reescribiendo la repetición, se olvidan el intento y la salida: no molestar otra vez. */
  function repetir() {
    setVisto((v) => ({ ...v, salioB: false, intento: false }));
    revisar();
  }

  function alFallar(e: InvalidEvent<HTMLInputElement>) {
    e.preventDefault(); // sin la burbuja del navegador
    setVisto((v) => ({ ...v, intento: true }));
    if (e.currentTarget.form?.querySelector("input:invalid, select:invalid, textarea:invalid") === e.currentTarget) e.currentTarget.focus();
  }

  // Al vaciar el formulario (cambio correcto) se olvida lo escrito.
  useEffect(() => {
    const form = refA.current?.form;
    const limpiar = () => {
      refA.current?.setCustomValidity("");
      refB.current?.setCustomValidity("");
      setValores(["", ""]);
      setVisto({ salioA: false, salioB: false, intento: false });
    };
    form?.addEventListener("reset", limpiar);
    return () => form?.removeEventListener("reset", limpiar);
  }, []);

  const comun = { autoComplete: "new-password", minLength: MIN, required, onInvalid: alFallar, "data-aviso": "" };
  return (
    <>
      <div className="campo-clave">
        <label>
          {label}
          <PasswordInput ref={refA} name="password" {...comun} onChange={revisar} aria-invalid={primera ? true : undefined} aria-describedby={idA} onBlur={() => setVisto((v) => ({ ...v, salioA: true }))} />
        </label>
        <span id={idA} className="aviso-campo mal" aria-live="polite">{primera}</span>
      </div>
      <div className="campo-clave">
        <label>
          {repeatLabel}
          <PasswordInput ref={refB} name="password2" {...comun} onChange={repetir} aria-invalid={segunda ? true : undefined} aria-describedby={idB} onBlur={() => setVisto((v) => ({ ...v, salioB: true }))} />
        </label>
        <span id={idB} className={`aviso-campo ${segunda ? "mal" : "bien"}`} aria-live="polite">{segunda || (coinciden ? "Las contraseñas coinciden." : "")}</span>
      </div>
    </>
  );
}
