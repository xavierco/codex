import { redirect } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import Brand from "@/components/Brand";
import { hasUsers } from "@/lib/accounts";
import { setupAction } from "../actions";
import PasswordInput from "@/components/PasswordInput";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (await hasUsers()) redirect("/ingresar");
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Configure su consultorio</h1>
      <p className="muted">Se hace una sola vez. Esta cuenta será la del odontólogo.</p>
      <ActionForm action={setupAction} submit="Crear consultorio">
        <label>Nombre del consultorio <input name="clinic" required /></label>
        <label>RIF (opcional) <input name="rif" placeholder="J-12345678-9" /></label>
        <label>Su nombre y apellido <input name="full_name" required /></label>
        <label>Usuario <input name="username" autoCapitalize="none" autoComplete="username" required /></label>
        <label>Contraseña (mínimo 8) <PasswordInput name="password" autoComplete="new-password" minLength={8} required /></label>
        <label>Repita la contraseña <PasswordInput name="password2" autoComplete="new-password" minLength={8} required /></label>
      </ActionForm>
    </main>
  );
}
