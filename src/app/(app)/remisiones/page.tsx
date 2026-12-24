import Link from "next/link";
import ReferralCard from "@/components/ReferralCard";
import { medicos } from "@/lib/doctors";
import { referrals } from "@/lib/referrals";
import { requirePermiso } from "@/lib/guardas";
import { esClinico } from "@/lib/permisos";

export default async function ReferralsPage() {
  const user = await requirePermiso("/remisiones");
  const todos = await medicos(user);
  const lista = await referrals(user);
  const card = (r: (typeof lista)[number]) => <ReferralCard key={r.id} referral={r} todos={todos} dentist={esClinico(user)} showPatient />;
  const grupo = (status: string) => lista.filter((r) => r.status === status);
  return (
    <div className="stack">
      <h1>Remisiones</h1>
      {lista.length === 0 && <p className="empty">Sin remisiones. Se hacen desde la ficha del paciente, en «Remitir a otro médico».</p>}
      {(["pendiente", "agendada"] as const).map((status) => grupo(status).length > 0 && (
        <section key={status} className="stack list-grid">
          <h2>{status === "pendiente" ? "Por agendar" : "Agendadas"}</h2>
          {grupo(status).map(card)}
        </section>
      ))}
      {grupo("atendida").length > 0 && (
        <details>
          <summary>Atendidas ({grupo("atendida").length})</summary>
          <div className="stack">{grupo("atendida").map(card)}</div>
        </details>
      )}
      <p><Link href="/">Volver a la agenda</Link></p>
    </div>
  );
}
