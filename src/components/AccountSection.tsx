import { changePasswordAction, recoveryCodeAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { hasRecoveryCode } from "@/lib/accounts";
import type { User } from "@/lib/core";

export default async function AccountSection({ user }: { user: User }) {
  const dentist = user.role === "odontologo";
  const hasCode = dentist && (await hasRecoveryCode(user));
  return (
    <section className="card stack" id="cuenta">
      <h2>Mi cuenta</h2>
      <details>
        <summary>Cambiar mi contraseña</summary>
        <ActionForm action={changePasswordAction} submit="Cambiar contraseña" resetOnOk>
          <label>Contraseña actual <input name="current" type="password" autoComplete="current-password" required /></label>
          <label>Contraseña nueva (mínimo 8) <input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
          <label>Repita la nueva <input name="password2" type="password" autoComplete="new-password" minLength={8} required /></label>
        </ActionForm>
      </details>
      {dentist && (
        <details>
          <summary>Código de recuperación</summary>
          <p className="muted">
            {hasCode
              ? "Ya tiene un código. Si lo perdió, genere otro: el anterior dejará de servir."
              : "Sirve para entrar si olvida su contraseña. Se muestra una sola vez y se usa una sola vez."}
          </p>
          <ActionForm action={recoveryCodeAction} submit="Generar código" resetOnOk>
            <label>Contraseña actual <input name="current" type="password" autoComplete="current-password" required /></label>
          </ActionForm>
        </details>
      )}
    </section>
  );
}
