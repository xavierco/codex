import { changePasswordAction, miNombreAction, recoveryCodeAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import EmailSection from "@/components/EmailSection";
import { hasRecoveryCode } from "@/lib/accounts";
import { claveTemporalDe } from "@/lib/email-reset";
import { formatDateTime } from "@/lib/time";
import type { User } from "@/lib/core";
import { correoActivo } from "@/lib/mail";
import { esAdmin } from "@/lib/permisos";
import NewPasswordFields from "@/components/NewPasswordFields";
import PasswordInput from "@/components/PasswordInput";
import PasskeySection from "@/components/PasskeySection";
import PhoneSection from "@/components/PhoneSection";
import TratoSelect from "@/components/TratoSelect";
import { especialidadPropia, SPECIALTIES } from "@/lib/doctors";
import { separarTrato } from "@/lib/trato";
import { passkeysEnabled } from "@/lib/passkeys";

export default async function AccountSection({ user }: { user: User }) {
  const dentist = esAdmin(user);
  const hasCode = dentist && (await hasRecoveryCode(user));
  const owner = user.role === "odontologo";
  const especialidad = owner ? await especialidadPropia(user) : "";
  const conocida = !especialidad || SPECIALTIES.includes(especialidad);
  const escrito = separarTrato(user.fullName);
  const temporal = await claveTemporalDe(user.id);
  return (
    <section className="card stack" id="cuenta">
      <h2>Mi cuenta</h2>
      {temporal && <p className="muted small">Última contraseña temporal: se la dio {temporal.por} el {formatDateTime(temporal.fecha)}.</p>}
      {dentist && (
        <details>
          <summary>Mi trato y nombre</summary>
          <ActionForm action={miNombreAction} submit="Guardar nombre">
            <div className="row">
              <TratoSelect actual={escrito.trato} />
              <label>Nombre y apellido <input name="full_name" defaultValue={escrito.nombre} required autoComplete="name" /></label>
            </div>
            {owner && (
              <div className="row">
                <label>Especialidad
                  <select name="specialty" defaultValue={conocida ? especialidad : "Otra"}>
                    <option value="">Sin especialidad</option>
                    {SPECIALTIES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </label>
                <label>Si es «Otra», cuál <input name="other" defaultValue={conocida ? "" : especialidad} maxLength={60} /></label>
              </div>
            )}
          </ActionForm>
        </details>
      )}
      <details>
        <summary>Cambiar mi contraseña</summary>
        <ActionForm action={changePasswordAction} submit="Cambiar contraseña" resetOnOk>
          <label>Contraseña actual <PasswordInput name="current" autoComplete="current-password" required /></label>
          <NewPasswordFields repeatLabel="Repita la nueva" />
        </ActionForm>
      </details>
      {correoActivo() && <EmailSection user={user} />}
      <PhoneSection user={user} />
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
