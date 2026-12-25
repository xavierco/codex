import Link from "next/link";
import ImportPrecios from "@/components/ImportPrecios";
import { listServices } from "@/lib/billing";
import { requirePermiso } from "@/lib/guardas";

export default async function ImportPreciosPage() {
  const user = await requirePermiso("/ajustes/precios/importar");
  return (
    <div className="stack">
      <div className="split">
        <h1>Importar precios</h1>
        <Link className="button" href="/ajustes#precios">Volver</Link>
      </div>
      <div className="card stack">
        <p>Acepta archivos .xlsx o .csv con una columna de tratamientos y otra de precios. Máximo 2000 filas y 2 MB.</p>
        <p>La lista de precios es en dólares (USD o «Ref»): no se convierte ninguna otra moneda.</p>
        <p>Antes de guardar verás qué se agrega y qué cambia. No se quita ningún tratamiento ni se tocan cobros anteriores.</p>
      </div>
      <div className="actions">
        <a className="button" href="/api/precios/exportar?formato=excel&plantilla=1">Descargar plantilla</a>
        <a className="button ghost" href="/api/precios/exportar?formato=csv&plantilla=1">Plantilla CSV</a>
      </div>
      <ImportPrecios actuales={await listServices(user)} />
    </div>
  );
}
