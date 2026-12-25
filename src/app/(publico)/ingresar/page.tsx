import Link from "next/link";
import { redirect } from "next/navigation";
import IngresoForm from "@/components/IngresoForm";
import Brand from "@/components/Brand";
import IrASoporte from "@/components/IrASoporte";
import VersionNueva from "@/components/VersionNueva";
import { version } from "@/lib/version";
import SiteFooter from "@/components/SiteFooter";
import { hasUsers } from "@/lib/accounts";
import { correoActivo } from "@/lib/mail";
import { currentUser } from "@/lib/session";
import PasskeyLogin from "@/components/PasskeyLogin";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (!(await hasUsers())) redirect("/inicio");
  if (await currentUser()) redirect("/");
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Ingresar</h1>
      <IngresoForm invitaciones={correoActivo()} />
      <PasskeyLogin />
      <Link href="/recuperar">{correoActivo() ? "Olvidé mi usuario o contraseña" : "Olvidé mi contraseña"}</Link>
      <VersionNueva v={version()} />
      <IrASoporte />
      <SiteFooter />
    </main>
  );
}
