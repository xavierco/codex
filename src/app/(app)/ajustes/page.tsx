import { addAssistantAction, assistantPasswordAction, deactivateUserAction, removeLogoAction, setLogoNameAction, uploadLogoAction } from "@/app/actions";
import { addServiceAction, fiscalDataAction, removeServiceAction } from "@/app/money-actions";
import { hoursAction } from "@/app/reminder-actions";
import AccountSection from "@/components/AccountSection";
import ActionForm from "@/components/ActionForm";
import BackupSection from "@/components/BackupSection";
import LogoField from "@/components/LogoField";
import { listUsers } from "@/lib/accounts";
import { fiscalData, listServices } from "@/lib/billing";
import { hasLogo } from "@/lib/logo";
import { formatUsd } from "@/lib/money";
import { getHours, WEEKDAYS } from "@/lib/schedule";
import { requireUser } from "@/lib/session";
import PasswordInput from "@/components/PasswordInput";

export default async function SettingsPage() {
  const user = await requireUser();
  if (user.role !== "odontologo") {
    return (
      <div className="stack">
        <h1>Ajustes</h1>
        <AccountSection user={user} />
        <p className="muted">Los usuarios y el respaldo los administra el odontólogo.</p>
      </div>
    );
  }
  const users = await listUsers(user);
  const fiscal = await fiscalData(user);
  const services = await listServices(user);
  const hours = await getHours(user);
  const logo = await hasLogo(user.clinicId);
  return (
    <div className="stack">
      <h1>Ajustes</h1>
      <AccountSection user={user} />
      <BackupSection user={user} />
      <section className="card stack">
        <h2>Logo de tu consultorio</h2>
        <p className="muted">Se muestra en el menú junto a «Powered by Citadent».</p>
        {logo.has && (
          <img className="logo-preview" src={`/api/clinica/logo?v=${logo.version}`} alt="Logo del consultorio" width={64} height={64} />
        )}
        <ActionForm action={uploadLogoAction} submit="Subir logo" resetOnOk>
          <LogoField />
          <label className="check"><input type="checkbox" name="show_name" defaultChecked /> Mostrar también el nombre del consultorio junto al logo (desmárcalo si tu logo ya trae el nombre)</label>
        </ActionForm>
        {logo.has && (
          <ActionForm action={setLogoNameAction} submit="Guardar">
            <label className="check"><input type="checkbox" name="show_name" defaultChecked={logo.showName} /> Mostrar también el nombre del consultorio junto al logo (desmárcalo si tu logo ya trae el nombre)</label>
          </ActionForm>
        )}
        {logo.has && (
          <ActionForm action={removeLogoAction} submit="Quitar logo" className="inline" buttonClass="button danger" confirm="¿Quitar el logo del consultorio?" />
        )}
      </section>
      <section className="card stack">
        <h2>Datos fiscales</h2>
        <p className="muted">Encabezan las relaciones que entrega al contador.</p>
        <ActionForm action={fiscalDataAction} submit="Guardar datos">
          <label>Nombre o razón social <input name="legal_name" defaultValue={fiscal.legal_name} placeholder={user.fullName} /></label>
          <label>RIF <input name="rif" defaultValue={fiscal.rif} placeholder="V-12345678-9" /></label>
          <label>Domicilio fiscal <input name="address" defaultValue={fiscal.address} /></label>
        </ActionForm>
      </section>
      <section className="card stack">
        <h2>Horario de atención</h2>
        <p className="muted">Sirve para proponer huecos libres al reprogramar. Los feriados nacionales se saltan solos.</p>
        <ActionForm action={hoursAction} submit="Guardar horario">
          <div className="actions" role="group" aria-label="Días de atención">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label className="check" key={d}><input type="checkbox" name="days" value={d} defaultChecked={hours.days.includes(d)} /> {WEEKDAYS[d]}</label>
            ))}
          </div>
          <div className="row">
            <label>Desde <input type="time" name="from" defaultValue={hours.from} required /></label>
            <label>Hasta <input type="time" name="to" defaultValue={hours.to} required /></label>
          </div>
          <div className="row">
            <label>Descanso desde <input type="time" name="break_from" defaultValue={hours.breakFrom} /></label>
            <label>Descanso hasta <input type="time" name="break_to" defaultValue={hours.breakTo} /></label>
          </div>
        </ActionForm>
      </section>
      <section className="card stack">
        <h2>Lista de precios</h2>
        <p className="muted">Aparecen como botones al hacer un cobro.</p>
        {services.map((s) => (
          <div className="line" key={s.id}>
            <span>{s.name} · {formatUsd(s.price_usd_cents)}</span>
            <ActionForm action={removeServiceAction.bind(null, s.id)} submit="Quitar" className="inline" buttonClass="button ghost" />
          </div>
        ))}
        <ActionForm action={addServiceAction} submit="Agregar a la lista" resetOnOk>
          <div className="row">
            <label>Tratamiento <input name="name" required /></label>
            <label className="narrow">USD <input name="price" inputMode="decimal" required /></label>
          </div>
        </ActionForm>
      </section>
      <section className="stack">
        <h2>Usuarios</h2>
        {users.map((u) => (
          <div className="card" key={u.id}>
            <div className="split">
              <p><strong>{u.full_name}</strong><br /><span className="muted">{u.username} · {u.role === "odontologo" ? "Odontólogo" : "Asistente"}{u.active ? "" : " · desactivado"}</span></p>
              {u.role === "asistente" && u.active && (
                <ActionForm action={deactivateUserAction.bind(null, u.id)} submit="Desactivar" className="inline" buttonClass="button danger" confirm={`¿Desactivar a ${u.full_name}?`} />
              )}
            </div>
            {u.role === "asistente" && u.active && (
              <details>
                <summary>Ponerle una contraseña nueva</summary>
                <ActionForm action={assistantPasswordAction.bind(null, u.id)} submit="Guardar contraseña" resetOnOk>
                  <label>Contraseña nueva (mínimo 8) <PasswordInput name="password" autoComplete="new-password" minLength={8} required /></label>
                </ActionForm>
              </details>
            )}
          </div>
        ))}
      </section>
      <section className="card stack">
        <h2>Agregar asistente</h2>
        <p className="muted">Ve la agenda y los datos de contacto. No ve la historia clínica.</p>
        <ActionForm action={addAssistantAction} submit="Crear usuario" resetOnOk>
          <label>Nombre y apellido <input name="full_name" required /></label>
          <label>Usuario <input name="username" autoCapitalize="none" autoComplete="off" required /></label>
          <label>Contraseña (mínimo 8) <PasswordInput name="password" autoComplete="new-password" minLength={8} required /></label>
        </ActionForm>
      </section>
    </div>
  );
}
