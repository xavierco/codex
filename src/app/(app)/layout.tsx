import type { ReactNode } from "react";
import Nav from "@/components/Nav";
import { requireUser } from "@/lib/session";
import { logoutAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <>
      <header className="topbar">
        <div>
          <strong>{user.clinicName}</strong>
          <span>{user.fullName}</span>
        </div>
        <form action={logoutAction}><button className="button ghost">Salir</button></form>
      </header>
      <Nav dentist={user.role === "odontologo"} />
      <main className="page">{children}</main>
    </>
  );
}
