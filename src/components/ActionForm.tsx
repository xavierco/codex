"use client";

import { FormEvent, ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/app/actions";
import { Errores } from "@/components/Campo";
import { esVersionVieja, MSG_VERSION } from "@/components/VersionNueva";
import { type OpKey, opKeyFor } from "@/lib/op-key";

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
  /** Cobros y pagos: envía `op_key` para que un reintento o un doble clic no guarde dos veces. */
  idempotent?: boolean;
};

export default function ActionForm({ action, children, submit, className = "stack", buttonClass = "button primary", resetOnOk, confirm, onOk, prepare, idempotent }: Props) {
  const operacion = useRef<OpKey | null>(null);
  // Con una pantalla de antes de actualizar, el envío no queda mudo ni borra lo escrito.
  const [state, formAction, pending] = useActionState(async (previo: FormState, datos: FormData): Promise<FormState> => {
    try {
      return await action(previo, datos);
    } catch (error) {
      if (esVersionVieja(error)) return { error: MSG_VERSION };
      // Se cortó la conexión: el formulario queda como está y, al reintentar, la misma clave evita el duplicado.
      if (idempotent && error instanceof TypeError) return { error: "No se pudo confirmar. Revise la conexión y vuelva a intentarlo sin cambiar los datos: no se guardará dos veces." };
      throw error;
    }
  }, {});
  const ref = useRef<HTMLFormElement>(null);
  // La pregunta de «ya tiene cita ese día» se quita con «Volver» o al cambiar algo.
  const [vista, setVista] = useState<FormState | null>(null);
  const repetida = vista === state ? undefined : state.repetida;

  useEffect(() => {
    if (!state.ok) return;
    operacion.current = null; // guardado: lo que siga es otra operación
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
    if (idempotent) {
      operacion.current = opKeyFor(operacion.current, data);
      data.set("op_key", operacion.current.key);
    }
    startTransition(() => formAction(data));
  }

  /** «Sí, agendar otra»: lo mismo que está escrito, más la confirmación. */
  function confirmarOtra(dia: string) {
    const data = new FormData(ref.current!);
    data.set("otra_ese_dia", dia);
    startTransition(() => formAction(data));
  }

  return (
    <form ref={ref} action={formAction} onSubmit={onSubmit} onInvalidCapture={onInvalid} onInput={() => { setLocalError(""); setVista(state); }} className={className}>
      <Errores.Provider value={state.campos ?? {}}>{children}</Errores.Provider>
      {(localError || state.error) && <p className="notice error" role="alert">{localError || state.error}</p>}
      {state.ok && !pending && <p className="notice ok" role="status">{state.ok}</p>}
      {repetida ? (
        <div className="notice warn stack" role="alert">
          <p>{repetida.aviso} ¿Agendar otra?</p>
          <div className="actions">
            <button type="button" className="button primary" disabled={pending} onClick={() => confirmarOtra(repetida.dia)}>{pending ? "Guardando…" : "Sí, agendar otra"}</button>
            <button type="button" className="button" disabled={pending} onClick={() => setVista(state)}>Volver</button>
          </div>
        </div>
      ) : <button type="submit" className={buttonClass} disabled={pending}>{pending ? "Guardando…" : submit}</button>}
    </form>
  );
}
