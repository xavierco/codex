import ActionForm from "@/components/ActionForm";
import { voidAction } from "@/app/money-actions";
import type { VoidKind } from "@/lib/billing";

export default function VoidForm({ kind, id, path, label = "Anular" }: { kind: VoidKind; id: string; path: string; label?: string }) {
  return (
    <details>
      <summary className="muted small">{label}</summary>
      <ActionForm action={voidAction.bind(null, kind, id, path)} submit="Confirmar anulación" buttonClass="button danger" confirm="Queda registrado como anulado y no se puede deshacer. ¿Continuar?">
        <label>Motivo <input name="reason" required minLength={3} /></label>
      </ActionForm>
    </details>
  );
}
