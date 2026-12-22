import { addAssistantAction, assistantPasswordAction, deactivateUserAction } from "@/app/actions";
import AccountSection from "@/components/AccountSection";
import ActionForm from "@/components/ActionForm";
import BackupSection from "@/components/BackupSection";
import { listUsers } from "@/lib/accounts";
import { requireUser } from "@/lib/session";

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
  return (
    <div className="stack">
      <h1>Ajustes</h1>
      <AccountSection user={user} />
      <BackupSection user={user} />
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
                  <label>Contraseña nueva (mínimo 8) <input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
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
          <label>Contraseña (mínimo 8) <input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        </ActionForm>
      </section>
    </div>
  );
}
