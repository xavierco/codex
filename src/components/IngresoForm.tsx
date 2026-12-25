"use client";

import { useEffect, useState } from "react";
import { activarAction, loginAction, type FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import NewPasswordFields from "@/components/NewPasswordFields";
import PasswordInput from "@/components/PasswordInput";
import { PhoneField } from "@/components/ContactFields";
import { ACEPTO_WHATSAPP } from "@/lib/contacto";
import { CLAVE_AYUDA } from "@/lib/support/forma";

/** Ingreso. Si la clave es temporal (invitación, o la que dio un administrador), antes de entrar se crea la contraseña. */
export default function IngresoForm({ invitaciones }: { invitaciones: boolean }) {
  const [datos, setDatos] = useState({ username: "", temporal: "" });
  const [crear, setCrear] = useState(false);
  const [movil, setMovil] = useState<FormState["movil"]>();

  // Sin sesión no queda nada del chat de quien estaba antes en esta pestaña.
  useEffect(() => {
    try {
      for (const clave of Object.keys(sessionStorage)) if (clave.startsWith(`${CLAVE_AYUDA}:`)) sessionStorage.removeItem(clave);
    } catch {
      // Sin almacenamiento no hay nada que borrar.
    }
  }, []);

  if (!crear) {
    return (
      <ActionForm key="entrar" action={loginAction} submit="Entrar" onOk={(s) => { setMovil(s.movil); setCrear(true); }}
        prepare={async (d) => setDatos({ username: String(d.get("username")), temporal: String(d.get("password")) })}>
        <label>Usuario <input name="username" autoCapitalize="none" autoComplete="username" required /></label>
        <label>Contraseña <PasswordInput name="password" autoComplete="current-password" required /></label>
        <label className="check"><input type="checkbox" name="remember" /> <span>Recordar este equipo por 30 días. Úsalo solo en tu equipo personal.</span></label>
        {invitaciones && <p className="muted small">¿Primer ingreso? Escribe tu usuario y, como contraseña, la clave temporal que te llegó al correo o que te dio un administrador.</p>}
      </ActionForm>
    );
  }
  return (
    <ActionForm key="crear" action={activarAction} submit="Crear contraseña y entrar">
      <p className="notice ok" role="status">Crea tu contraseña para entrar. La clave con la que entraste deja de servir.</p>
      <input type="hidden" name="username" value={datos.username} />
      <input type="hidden" name="temporal" value={datos.temporal} />
      <NewPasswordFields />
      {movil && (
        <>
          <PhoneField prefijo={movil.prefijo} numero={movil.numero} />
          <label className="check"><input type="checkbox" name="whatsapp_soporte" /> {ACEPTO_WHATSAPP}</label>
        </>
      )}
    </ActionForm>
  );
}
