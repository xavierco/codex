"use client";

import { useState } from "react";
import { requestResetAction, resetByEmailAction } from "@/app/email-actions";
import ActionForm from "@/components/ActionForm";
import NewPasswordFields from "@/components/NewPasswordFields";

/** Paso 1: el correo. Paso 2: el código recibido y la contraseña nueva. El texto del paso 2 no depende de si la cuenta existe. */
export default function EmailReset({ contacto }: { contacto: string }) {
  const [correo, setCorreo] = useState("");
  const [enviado, setEnviado] = useState(false);

  if (!enviado) {
    return (
      <ActionForm action={requestResetAction} submit="Enviarme el código" onOk={() => setEnviado(true)}>
        {/* Igual para todos: no depende del correo que se escriba. */}
        <p className="muted small">
          Solo funciona si ya registraste y confirmaste tu correo en Ajustes → Mi cuenta. Si no,{" "}
          <a href="#codigo" onClick={() => document.getElementById("codigo")?.setAttribute("open", "")}>usa tu código de recuperación</a> o pide ayuda en {contacto}.
        </p>
        <label>Tu correo <input name="email" type="email" autoComplete="email" autoCapitalize="none" value={correo} onChange={(e) => setCorreo(e.target.value)} required /></label>
      </ActionForm>
    );
  }
  return (
    <>
      <p className="notice ok" role="status">Si el correo está registrado, te llegará un mensaje con tu usuario y un código. Revisa también el correo no deseado.</p>
      <ActionForm action={resetByEmailAction} submit="Cambiar contraseña y entrar">
        <input type="hidden" name="email" value={correo} />
        <label>Código recibido <input name="code" autoCapitalize="characters" autoComplete="one-time-code" placeholder="XXXX-XXXX" required /></label>
        <NewPasswordFields />
      </ActionForm>
      <button type="button" className="button ghost" onClick={() => setEnviado(false)}>Usar otro correo o pedir otro código</button>
    </>
  );
}
