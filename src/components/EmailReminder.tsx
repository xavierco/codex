import Link from "next/link";
import { postponeEmailAction } from "@/app/email-actions";
import { contactoDe } from "@/lib/accounts";
import { PARA_QUE } from "@/lib/contacto";
import type { User } from "@/lib/core";
import { correoDe } from "@/lib/email-reset";
import { correoActivo } from "@/lib/mail";
import { correoPospuesto } from "@/lib/session";

/** En la pantalla de entrada, a quien le falta correo confirmado o teléfono. «Ahora no» lo calla hasta otro ingreso o un día. */
export default async function EmailReminder({ user }: { user: User }) {
  const { phone } = await contactoDe(user.id);
  const { correo, pendiente, sinConfirmar } = await correoDe(user.id);
  const faltaCorreo = correoActivo() && !correo; // con el correo apagado no hay cómo confirmarlo: no se pide
  if ((phone && !faltaCorreo) || (await correoPospuesto())) return null;
  const porConfirmar = faltaCorreo && !!sinConfirmar;
  const titulo = porConfirmar ? "Confirma tu correo" : !faltaCorreo ? "Añade tu teléfono" : phone ? "Registra tu correo para no quedarte fuera" : "Completa tu correo y tu teléfono";
  const boton = porConfirmar || (faltaCorreo && pendiente && phone) ? "Confirmar mi correo" : !faltaCorreo ? "Añadir mi teléfono" : phone ? "Registrar mi correo" : "Completar mis datos";
  return (
    <section className="card stack aviso-correo" aria-label={titulo}>
      <h2>{titulo}</h2>
      <p className="muted">
        {PARA_QUE}
        {porConfirmar && ` ${sinConfirmar} está sin confirmar.`}
        {faltaCorreo && (pendiente ? " Te falta escribir el código que enviamos para confirmar tu correo." : " Sin un correo confirmado no podrás recuperar tu usuario ni tu contraseña por correo.")}
        {user.role === "asistente" && " Son recomendados, no obligatorios."}
      </p>
      <div className="actions">
        <Link className="button primary" href="/ajustes#cuenta">{boton}</Link>
        <form action={postponeEmailAction}>
          <button type="submit" className="button ghost">Ahora no</button>
        </form>
      </div>
    </section>
  );
}
