import { addBranchAction, branchActiveAction, defaultBranchAction, updateBranchAction } from "@/app/branch-actions";
import ActionForm from "@/components/ActionForm";
import type { Branch } from "@/lib/branches";

function Fields({ branch }: { branch?: Branch }) {
  return (
    <>
      <label>Nombre de la sede <input name="name" defaultValue={branch?.name} maxLength={80} required placeholder="Sede Centro" /></label>
      <label>Dirección <input name="address" defaultValue={branch?.address} maxLength={200} /></label>
      <label>Teléfono <input name="phone" type="tel" defaultValue={branch?.phone} maxLength={40} /></label>
    </>
  );
}

export default function BranchSettings({ branches }: { branches: Branch[] }) {
  return (
    <section className="card stack" id="sedes">
      <h2>Sedes del consultorio</h2>
      <p className="muted">Con dos o más sedes activas, la agenda permite elegir y filtrar por sede.</p>
      {branches.map((b) => (
        <div className="stack" key={b.id}>
          <p>
            <strong>{b.name}</strong>{b.is_default && <> <span className="badge">Principal</span></>}{!b.is_active && <> <span className="badge">Desactivada</span></>}
            <br /><span className="muted small">{[b.address, b.phone].filter(Boolean).join(" · ") || "Sin dirección ni teléfono"}</span>
          </p>
          <details>
            <summary>Editar {b.name}</summary>
            <div className="stack">
              <ActionForm action={updateBranchAction.bind(null, b.id)} submit="Guardar sede"><Fields branch={b} /></ActionForm>
              <div className="actions">
                {b.is_active && !b.is_default && <ActionForm action={defaultBranchAction.bind(null, b.id)} submit="Marcar como principal" className="inline" buttonClass="button" />}
                <ActionForm
                  action={branchActiveAction.bind(null, b.id, !b.is_active)}
                  submit={b.is_active ? "Desactivar" : "Activar"}
                  className="inline"
                  buttonClass={b.is_active ? "button danger" : "button"}
                  confirm={b.is_active ? `¿Desactivar ${b.name}? Las citas que ya tiene la conservan.` : undefined}
                />
              </div>
            </div>
          </details>
        </div>
      ))}
      <details open={!branches.length}>
        <summary>Agregar sede</summary>
        <ActionForm action={addBranchAction} submit="Agregar sede" resetOnOk>
          <Fields />
          <label className="check"><input type="checkbox" name="is_default" /> Marcar como sede principal</label>
        </ActionForm>
      </details>
    </section>
  );
}
