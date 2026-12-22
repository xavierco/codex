"use client";

import { FormEvent, ReactNode, startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/app/actions";

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  children?: ReactNode;
  submit: string;
  className?: string;
  buttonClass?: string;
  resetOnOk?: boolean;
  confirm?: string;
  onOk?: () => void;
  /** Ajusta los datos antes de enviarlos; si devuelve texto, es un error y no se envía. */
  prepare?: (data: FormData) => Promise<string | void>;
};

export default function ActionForm({ action, children, submit, className = "stack", buttonClass = "button primary", resetOnOk, confirm, onOk, prepare }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!state.ok) return;
    if (resetOnOk) ref.current?.reset();
    onOk?.();
    // Solo al llegar una respuesta nueva.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Se envía a mano para que un error no borre lo que ya se escribió.
  const [localError, setLocalError] = useState("");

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
    <form ref={ref} action={formAction} onSubmit={onSubmit} className={className}>
      {children}
      {(localError || state.error) && <p className="notice error" role="alert">{localError || state.error}</p>}
      {state.ok && !pending && <p className="notice ok" role="status">{state.ok}</p>}
      <button type="submit" className={buttonClass} disabled={pending}>{pending ? "Guardando…" : submit}</button>
    </form>
  );
}
