import type { ReactNode } from "react";
import Avatar from "@/components/Avatar";
import Brand from "@/components/Brand";
import Icon from "@/components/Icon";
import Nav from "@/components/Nav";
import { shortName } from "@/lib/messages";
import { requireUser } from "@/lib/session";
import { logoutAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <div className="shell">
      <aside className="side">
        <div className="side-brand">
          <Brand />
          <strong>{user.clinicName}</strong>
        </div>
        <div className="side-panel">
        <header className="topbar">
          <div className="who">
            <Avatar name={user.fullName} />
            <div>
              <strong>Hola, {shortName(user.fullName)}</strong>
              <span>{user.clinicName}</span>
            </div>
          </div>
          <form action={logoutAction}>
            <button className="icon-button" aria-label="Salir" title="Salir"><Icon name="logout" /></button>
          </form>
        </header>
        <Nav dentist={user.role === "odontologo"} />
        </div>
      </aside>
      <main className="page">{children}</main>
    </div>
  );
}
