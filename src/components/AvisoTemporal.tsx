import { avisoTemporalAction } from "@/app/actions";
import type { User } from "@/lib/core";
import { claveTemporalDe } from "@/lib/email-reset";
import { formatDateTime } from "@/lib/time";

/** Al entrar después de una clave temporal que dio otra persona: que quien usa la cuenta lo sepa. */
export default async function AvisoTemporal({ user }: { user: User }) {
  const aviso = await claveTemporalDe(user.id);
  if (!aviso || aviso.visto) return null;
  return (
    <section className="card stack" role="alert">
      <h2>Le dieron una contraseña temporal</h2>
      <p>{aviso.por} se la dio el {formatDateTime(aviso.fecha)}. Si usted no la pidió, avise y cambie su contraseña.</p>
      <form action={avisoTemporalAction}><button type="submit" className="button">Entendido</button></form>
    </section>
  );
}
