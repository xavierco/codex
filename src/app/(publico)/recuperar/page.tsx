import VersionNueva from "@/components/VersionNueva";
import { version } from "@/lib/version";
import Link from "next/link";
import { redirect } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import Brand from "@/components/Brand";
import EmailReset from "@/components/EmailReset";
import { hasUsers } from "@/lib/accounts";
import { pistaDeEquipo, textoPista } from "@/lib/equipo";
import { CONTACTO, correoActivo } from "@/lib/mail";
import { marcaGuardada } from "@/lib/session";
import { recoverAction } from "@/app/actions";
import DeviceHint from "@/components/DeviceHint";
import NewPasswordFields from "@/components/NewPasswordFields";

export const dynamic = "force-dynamic";

export default async function RecoverPage() {
  if (!(await hasUsers())) redirect("/inicio");
  const porCorreo = correoActivo();
  const equipo = porCorreo ? await pistaDeEquipo(await marcaGuardada()) : null;
  const conCodigo = (
    <>
      <p className="muted">
        Para el odontólogo, con su código de recuperación. La asistente debe pedirle al odontólogo una contraseña nueva.
      </p>
      <ActionForm action={recoverAction} submit="Cambiar contraseña y entrar">
        <label>Usuario <input name="username" autoCapitalize="none" autoComplete="username" required /></label>
        <label>Código de recuperación <input name="code" autoCapitalize="characters" autoComplete="off" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" required /></label>
        <NewPasswordFields repeatLabel="Repita la nueva" />
      </ActionForm>
      <p className="muted small">¿Sin código? Se puede poner una contraseña nueva desde la computadora del consultorio: está explicado en el archivo README.</p>
    </>
  );
  return (
    <main className="page narrow-page">
      <VersionNueva v={version()} />
      <Brand />
      <h1>Recuperar la cuenta</h1>
      {porCorreo ? (
        <>
          {equipo && <DeviceHint texto={textoPista(equipo)} />}
          <EmailReset contacto={CONTACTO} />
          <details id="codigo">
            <summary>Tengo mi código de recuperación</summary>
            <div className="stack">{conCodigo}</div>
          </details>
        </>
      ) : (
        conCodigo
      )}
      <Link href="/ingresar">Volver a ingresar</Link>
    </main>
  );
}
