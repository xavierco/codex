"use client";

import { FormEvent, ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/app/actions";
import { Errores } from "@/components/Campo";
import { esVersionVieja, MSG_VERSION } from "@/components/VersionNueva";

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  children?: ReactNode;
  submit: string;
  className?: string;
  buttonClass?: string;
  resetOnOk?: boolean;
  confirm?: string;
  onOk?: (state: FormState) => void;
  /** Ajusta los datos antes de enviarlos; si devuelve texto, es un error y no se envía. */
  prepare?: (data: FormData) => Promise<string | void>;
};

export default function ActionForm({ action, children, submit, className = "stack", buttonClass = "button primary", resetOnOk, confirm, onOk, prepare }: Props) {
  // Con una pantalla de antes de actualizar, el envío no queda mudo ni borra lo escrito.
  const [state, formAction, pending] = useActionState(async (previo: FormState, datos: FormData): Promise<FormState> => {
    try {
      return await action(previo, datos);
    } catch (error) {
      if (esVersionVieja(error)) return { error: MSG_VERSION };
      throw error;
    }
  }, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!state.ok) return;
    if (resetOnOk) ref.current?.reset();
    onOk?.(state);
    // Solo al llegar una respuesta nueva.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Se envía a mano para que un error no borre lo que ya se escribió.
  const [localError, setLocalError] = useState("");

  // El navegador frena el envío (campo vacío, clave corta, correo mal escrito) antes de llegar a onSubmit: sin
  // esto la app no decía nada. Los campos con aviso propio (data-aviso) se encargan solos.
  function onInvalid(event: FormEvent<HTMLFormElement>) {
    const campo = event.target as HTMLInputElement;
    if (campo.dataset.aviso !== undefined || ref.current?.querySelector("input:invalid, select:invalid, textarea:invalid") !== campo) return;
    setLocalError(
      campo.validity.valueMissing ? "Falta completar un campo obligatorio."
        : campo.validity.tooShort ? `Debe tener al menos ${campo.minLength} caracteres.`
        : campo.validity.typeMismatch && campo.type === "email" ? "Escribe un correo válido."
        : campo.validationMessage,
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirm && !window.confirm(confirm)) return;
    const data = new FormData(event.currentTarget);
    const problem = (await prepare?.(data)) || "";
    setLocalError(problem);
    if (problem) return;
    startTransition(() => formAction(data));
  }

  return (
    <form ref={ref} action={formAction} onSubmit={onSubmit} onInvalidCapture={onInvalid} onInput={() => setLocalError("")} className={className}>
      <Errores.Provider value={state.campos ?? {}}>{children}</Errores.Provider>
      {(localError || state.error) && <p className="notice error" role="alert">{localError || state.error}</p>}
      {state.ok && !pending && <p className="notice ok" role="status">{state.ok}</p>}
      <button type="submit" className={buttonClass} disabled={pending}>{pending ? "Guardando…" : submit}</button>
    </form>
  );
}
