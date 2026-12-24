import { emailConfirmAction, emailCurrentCodeAction, emailRequestAction } from "@/app/email-actions";
import ActionForm from "@/components/ActionForm";
import PasswordInput from "@/components/PasswordInput";
import type { User } from "@/lib/core";
import { correoDe } from "@/lib/email-reset";

export default async function EmailSection({ user }: { user: User }) {
  const { correo, pendiente, sinConfirmar } = await correoDe(user.id);
  return (
    <>
      {/* Fuera del desplegable: al confirmar se pliega y el estado tiene que seguir a la vista. */}
      {correo && <p className="notice ok" role="status">Correo de recuperación confirmado: {correo}</p>}
      {sinConfirmar && <p className="notice warn">{sinConfirmar} está sin confirmar: hasta confirmarlo no sirve para recuperar la cuenta. Pulsa «Enviar código».</p>}
      <details open={!correo || Boolean(pendiente)}>
        <summary>{correo ? "Cambiar el correo de recuperación" : "Correo para recuperar la cuenta"}</summary>
        {!correo && <p className="muted">Sin correo confirmado. Sirve para recuperar su usuario y contraseña. Use un buzón que solo usted lea.</p>}
        {correo && (
          <>
            <p className="muted">Para cambiarlo, demuestra que eres tú con tu contraseña actual o con un código enviado a tu correo actual. Le avisaremos del cambio.</p>
            <ActionForm action={emailCurrentCodeAction} submit="Enviarme un código al correo actual" buttonClass="button ghost" />
          </>
        )}
        <ActionForm action={emailRequestAction} submit="Enviar código">
          <label>{correo ? "Correo nuevo" : "Su correo"} <input name="email" type="email" autoComplete="email" autoCapitalize="none" defaultValue={sinConfirmar ?? ""} required /></label>
          {correo && (
            <>
              <label>Contraseña actual <PasswordInput name="current" autoComplete="current-password" /></label>
              <label>O el código recibido en tu correo actual <input name="current_code" autoCapitalize="characters" autoComplete="off" placeholder="XXXX-XXXX" /></label>
            </>
          )}
        </ActionForm>
        {pendiente && (
          <ActionForm action={emailConfirmAction} submit="Confirmar correo" resetOnOk>
            <p className="muted">Enviamos un código a {pendiente}. Vence en 15 minutos.</p>
            <label>Código recibido <input name="code" autoCapitalize="characters" autoComplete="one-time-code" placeholder="XXXX-XXXX" required /></label>
          </ActionForm>
        )}
      </details>
    </>
  );
}
