import Link from "next/link";
import { redirect } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import Brand from "@/components/Brand";
import { hasUsers } from "@/lib/accounts";
import { recoverAction } from "../actions";
import PasswordInput from "@/components/PasswordInput";

export const dynamic = "force-dynamic";

export default async function RecoverPage() {
  if (!(await hasUsers())) redirect("/inicio");
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Recuperar la cuenta</h1>
      <p className="muted">
        Para el odontólogo, con su código de recuperación. La asistente debe pedirle al odontólogo una contraseña nueva.
      </p>
      <ActionForm action={recoverAction} submit="Cambiar contraseña y entrar">
        <label>Usuario <input name="username" autoCapitalize="none" autoComplete="username" required /></label>
        <label>Código de recuperación <input name="code" autoCapitalize="characters" autoComplete="off" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" required /></label>
        <label>Contraseña nueva (mínimo 8) <PasswordInput name="password" autoComplete="new-password" minLength={8} required /></label>
        <label>Repita la nueva <PasswordInput name="password2" autoComplete="new-password" minLength={8} required /></label>
      </ActionForm>
      <p className="muted small">¿Sin código? Se puede poner una contraseña nueva desde la computadora del consultorio: está explicado en el archivo README.</p>
      <Link href="/ingresar">Volver a ingresar</Link>
    </main>
  );
}
