import Link from "next/link";
import { guardarFiscalAction } from "@/app/money-actions";
import ActionForm from "@/components/ActionForm";
import { requirePermiso } from "@/lib/guardas";
import { adaptadorFiscal, MODOS_FISCALES } from "@/lib/seniat";

export default async function FiscalAdapterPage() {
  const user = await requirePermiso("/papeleo/fiscal");
  const config = await adaptadorFiscal(user);

  return (
    <div className="stack">
      <Link className="button ghost" href="/papeleo">‹ Papeleo</Link>
      <h1>Facturación fiscal</h1>
      <p className="notice warn">
        <strong>Citadent no emite facturas fiscales ni números de control.</strong> Sus recibos son comprobantes internos. La factura se emite solo con una
        imprenta digital o un software homologado ante el SENIAT.
      </p>
      <p>
        Estado: <strong>{config.mode === "interno" ? "Desactivado (comprobante interno)" : "Proveedor anotado, sin conexión: falta integrarlo y validarlo con su contador"}</strong>
      </p>
      <section className="card">
        <ActionForm action={guardarFiscalAction} submit="Guardar" key={config.mode + config.provider_name}>
          <label>Modo <select name="mode" defaultValue={config.mode}>{MODOS_FISCALES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
          <label>Proveedor <input name="provider_name" defaultValue={config.provider_name} /></label>
          <div className="row">
            <label>RIF del proveedor <input name="provider_rif" defaultValue={config.provider_rif} /></label>
            <label>Providencia o autorización <input name="authorization_ref" defaultValue={config.authorization_ref} /></label>
          </div>
        </ActionForm>
        <p className="muted small">No escriba claves ni contraseñas aquí. Mientras tanto, anote en cada cobro el número de factura y de control que le dé su medio autorizado.</p>
      </section>
    </div>
  );
}
