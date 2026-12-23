import { passkeyRemoveAction } from "@/app/passkey-actions";
import ActionForm from "@/components/ActionForm";
import PasskeyRegister from "@/components/PasskeyRegister";
import type { User } from "@/lib/core";
import { listPasskeys } from "@/lib/passkeys";

const date = (value: string | null) => (value ? new Date(value).toLocaleDateString("es-VE", { day: "numeric", month: "short", year: "numeric" }) : "nunca");

export default async function PasskeySection({ user }: { user: User }) {
  const mine = await listPasskeys(user);
  return (
    <details>
      <summary>Entrar con huella o Face ID</summary>
      <p className="muted">
        Registre su celular una vez y luego entre con un toque, sin escribir usuario ni contraseña. También sirve el PIN del equipo:
        use solo equipos suyos y con el bloqueo de pantalla activado.
      </p>
      {mine.length > 0 && (
        <ul className="stack">
          {mine.map((p) => (
            <li key={p.id} className="split">
              <span className="grow">
                <strong>{p.name}</strong><br />
                <span className="muted small">Agregado {date(p.created_at)} · último uso {date(p.last_used_at)}</span>
              </span>
              <ActionForm action={passkeyRemoveAction} submit="Quitar" buttonClass="button" confirm="¿Quitar este equipo? Ya no podrá entrar con huella.">
                <input type="hidden" name="id" value={p.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      <PasskeyRegister />
    </details>
  );
}
