import Link from "next/link";
import { redirect } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import Brand from "@/components/Brand";
import { hasUsers } from "@/lib/accounts";
import { currentUser } from "@/lib/session";
import { loginAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (!(await hasUsers())) redirect("/inicio");
  if (await currentUser()) redirect("/");
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Ingresar</h1>
      <ActionForm action={loginAction} submit="Entrar">
        <label>Usuario <input name="username" autoCapitalize="none" autoComplete="username" required /></label>
        <label>Contraseña <input name="password" type="password" autoComplete="current-password" required /></label>
      </ActionForm>
      <Link href="/recuperar">Olvidé mi contraseña</Link>
    </main>
  );
}
