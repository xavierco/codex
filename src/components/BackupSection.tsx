import { backupNowAction, saveBackupAction } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import { backupStatus, KEEP_DAYS } from "@/lib/backup";
import type { User } from "@/lib/core";
import { formatDateTime } from "@/lib/time";
import PasswordInput from "@/components/PasswordInput";

export default async function BackupSection({ user }: { user: User }) {
  const status = await backupStatus(user);
  return (
    <section className="card stack" id="respaldo">
      <h2>Respaldo</h2>
      <p className="muted">
        Copia cifrada de todo: pacientes, historias, radiografías y firmas. Se hace sola mientras la aplicación esté encendida
        (cada 2 horas si hubo cambios) y se guarda una por día durante {KEEP_DAYS} días.
      </p>
      {status && (
        <>
          {status.lastSuccessAt && (
            <p className="notice ok">
              Última copia: {formatDateTime(new Date(status.lastSuccessAt))} · {(status.lastBytes / 1048576).toFixed(1)} MB<br />
              <span className="small">{status.folder} · {status.lastFile}</span>
            </p>
          )}
          {status.lastError && <p className="notice error">{status.lastError}</p>}
          {status.sameDisk && (
            <p className="notice warn">
              Esta carpeta está en el mismo disco que los datos. Si ese disco se daña se pierden los dos, salvo que la carpeta se
              sincronice con la nube. Lo mejor es un disco externo o una carpeta de OneDrive o Google Drive.
            </p>
          )}
          <ActionForm action={backupNowAction} submit="Respaldar ahora" buttonClass="button" />
        </>
      )}
      <details open={!status}>
        <summary>{status ? "Cambiar carpeta o contraseña" : "Configurar"}</summary>
        <ActionForm action={saveBackupAction} submit="Guardar y respaldar">
          <label>Carpeta en la computadora del consultorio
            <input name="folder" defaultValue={status?.folder ?? ""} placeholder="E:\Respaldos" autoCapitalize="none" autoComplete="off" required />
          </label>
          <label>{status ? "Contraseña nueva (vacía: se mantiene la actual)" : "Contraseña del respaldo (mínimo 8)"}
            <PasswordInput name="password" autoComplete="new-password" minLength={8} required={!status} />
          </label>
          <label>Repita la contraseña
            <PasswordInput name="password2" autoComplete="new-password" minLength={8} required={!status} />
          </label>
          <p className="notice warn">
            Anote esta contraseña fuera de la computadora. Sin ella el respaldo no se puede abrir y nadie puede recuperarla.
          </p>
        </ActionForm>
      </details>
    </section>
  );
}
