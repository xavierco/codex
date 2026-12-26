import type { ReactNode } from "react";
import Avatar from "@/components/Avatar";
import AvisoWhatsApp from "@/components/AvisoWhatsApp";
import Brand from "@/components/Brand";
import Icon from "@/components/Icon";
import Nav from "@/components/Nav";
import SiteFooter from "@/components/SiteFooter";
import SupportChat from "@/components/SupportChat";
import VersionNueva from "@/components/VersionNueva";
import { fuenteNombre } from "../fuentes/nombre";
import { version } from "@/lib/version";
import { hasLogo } from "@/lib/logo";
import { waAlert } from "@/lib/whatsapp/web";
import { shortName } from "@/lib/messages";
import { requireUser } from "@/lib/session";
import { temaActual } from "@/lib/tema-actual";
import BotonModo from "@/components/BotonModo";
import { puede, ROL_NOMBRE } from "@/lib/permisos";
import { logoutAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const roleLabel = ROL_NOMBRE[user.role];
  const logo = await hasLogo(user.clinicId);
  const tema = await temaActual();
  const avisoWa = await waAlert(user);
  const conTema = tema !== "white";
  // Un nombre largo, o con una palabra muy larga, baja de tamaño para no partirse.
  const nombreLargo = user.clinicName.length > 28 || user.clinicName.split(/\s+/).some((palabra) => palabra.length > 14);
  return (
    <div className={logo.has ? "shell con-logo" : "shell"}>
      <aside className="side">
        <div className={logo.has ? "side-brand con-logo" : "side-brand"}>
          {logo.has ? (
            <>
              <span className="brand-logo"><img src={`/api/clinica/logo?v=${logo.version}`} alt={`Logo de ${user.clinicName}`} width={38} height={38} /></span>
              {logo.showName ? (
                <strong className={`brand-clinic principal ${nombreLargo ? "largo " : ""}${fuenteNombre.className}`}>{user.clinicName}</strong>
              ) : (
                <span className="visually-hidden">{user.clinicName}</span>
              )}
            </>
          ) : (
            <>
              <Brand />
              <span className="brand-word">Cita<b>dent</b></span>
              <strong className="brand-clinic">{user.clinicName}</strong>
            </>
          )}
        </div>
        <div className="side-panel">
        <div className="side-profile">
          <header className="topbar">
            <div className="who">
              {/* Por debajo de 1024px el menú no lleva la marca: el logo va aquí, en lugar de las iniciales. */}
              {logo.has && <img className="logo-movil" src={`/api/clinica/logo?v=${logo.version}`} alt={`Logo de ${user.clinicName}`} width={96} height={44} />}
              <Avatar name={user.fullName} />
              <div>
                <strong className="hola">Hola, {shortName(user.fullName)}</strong>
                <strong className="nombre-completo">{user.fullName}</strong>
                <span className={logo.has && !logo.showName ? "clinica visually-hidden" : "clinica"}>{user.clinicName}</span>
                <span className="rol">{roleLabel}</span>
                {logo.has && <span className="powered-by">Powered by Citadent</span>}
              </div>
            </div>
            <BotonModo oscuro={tema === "black"} />
            <form action={logoutAction}>
              <button className="icon-button" aria-label="Salir" title="Salir"><Icon name="logout" /></button>
            </form>
          </header>
        </div>
        <Nav muelita={conTema ? tema : undefined} ocultos={(["/caja", "/reportes", "/papeleo", "/usuarios"] as const).filter((ruta) => !puede(user, ruta))} />
        {conTema && <p className="t-powered">Powered by Citadent</p>}
        </div>
      </aside>
      <main className="page">{avisoWa && <AvisoWhatsApp desde={avisoWa.since} puedeReconectar={puede(user, "/ajustes/whatsapp")} />}{children}<SiteFooter /></main>
      <VersionNueva v={version()} />
      <SupportChat key={user.id} usuario={user.id} nombre={shortName(user.fullName).slice(0, 40)} v={version()} />
    </div>
  );
}
