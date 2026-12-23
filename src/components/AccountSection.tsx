import { changePasswordAction, recoveryCodeAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { hasRecoveryCode } from "@/lib/accounts";
import type { User } from "@/lib/core";
import PasswordInput from "@/components/PasswordInput";
import PasskeySection from "@/components/PasskeySection";
import { passkeysEnabled } from "@/lib/passkeys";

export default async function AccountSection({ user }: { user: User }) {
  const dentist = user.role === "odontologo";
  const hasCode = dentist && (await hasRecoveryCode(user));
  return (
    <section className="card stack" id="cuenta">
      <h2>Mi cuenta</h2>
      <details>
        <summary>Cambiar mi contraseña</summary>
        <ActionForm action={changePasswordAction} submit="Cambiar contraseña" resetOnOk>
          <label>Contraseña actual <PasswordInput name="current" autoComplete="current-password" required /></label>
          <label>Contraseña nueva (mínimo 8) <PasswordInput name="password" autoComplete="new-password" minLength={8} required /></label>
          <label>Repita la nueva <PasswordInput name="password2" autoComplete="new-password" minLength={8} required /></label>
        </ActionForm>
      </details>
      {passkeysEnabled() && <PasskeySection user={user} />}
      {dentist && (
        <details>
          <summary>Código de recuperación</summary>
          <p className="muted">
            {hasCode
              ? "Ya tiene un código. Si lo perdió, genere otro: el anterior dejará de servir."
              : "Sirve para entrar si olvida su contraseña. Se muestra una sola vez y se usa una sola vez."}
          </p>
          <ActionForm action={recoveryCodeAction} submit="Generar código" resetOnOk>
            <label>Contraseña actual <PasswordInput name="current" autoComplete="current-password" required /></label>
          </ActionForm>
        </details>
      )}
    </section>
  );
}
