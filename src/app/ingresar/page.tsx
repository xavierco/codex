import Link from "next/link";
import { redirect } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import Brand from "@/components/Brand";
import SiteFooter from "@/components/SiteFooter";
import { hasUsers } from "@/lib/accounts";
import { currentUser } from "@/lib/session";
import { loginAction } from "../actions";
import PasskeyLogin from "@/components/PasskeyLogin";
import PasswordInput from "@/components/PasswordInput";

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
        <label>Contraseña <PasswordInput name="password" autoComplete="current-password" required /></label>
        <label className="check"><input type="checkbox" name="remember" /> <span>Recordar este equipo por 30 días. Úsalo solo en tu equipo personal.</span></label>
      </ActionForm>
      <PasskeyLogin />
      <Link href="/recuperar">Olvidé mi contraseña</Link>
      <SiteFooter />
    </main>
  );
}
