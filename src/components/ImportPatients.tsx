"use client";

import Link from "next/link";
import { useActionState } from "react";
import { commitImportAction, CommitState, previewImportAction, PreviewState } from "@/app/import-actions";

const STATUS_LABEL = { nuevo: "Nuevo", existe: "Ya existe", error: "Error" } as const;

export default function ImportPatients() {
  const [preview, previewAction, previewing] = useActionState<PreviewState, FormData>(previewImportAction, {});
  const [commit, commitAction, committing] = useActionState<CommitState, FormData>(commitImportAction, {});
  const data = preview.preview;

  return (
    <div className="stack">
      <form action={previewAction} className="stack">
        <label>
          Archivo (.xlsx o .csv)
          <input type="file" name="file" accept=".xlsx,.csv" required />
        </label>
        {preview.error && <p className="notice error" role="alert">{preview.error}</p>}
        <button className="button primary" disabled={previewing}>{previewing ? "Revisando…" : "Revisar archivo"}</button>
      </form>

      {data && (
        <section className="stack">
          <h2>Vista previa</h2>
          <p>Nuevos: {data.counts.nuevo} · Ya existen: {data.counts.existe} · Con error: {data.counts.error}</p>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr><th>Línea</th><th>Nombre</th><th>Estado</th><th>Mensaje</th></tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.line}>
                    <td>{item.line}</td>
                    <td>{item.name}</td>
                    <td>{STATUS_LABEL[item.status]}</td>
                    <td>{item.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.total > data.items.length && (
            <p className="muted small">Se muestran {data.items.length} de {data.total} filas. Todas se revisan al importar.</p>
          )}

          <form action={commitAction} className="stack">
            <input type="hidden" name="rows" value={data.rowsJson} />
            {commit.error && <p className="notice error" role="alert">{commit.error}</p>}
            {commit.done && (
              <p className="notice ok" role="status">
                {`Se importaron ${commit.done.imported} pacientes; ${commit.done.existing} ya existían; ${commit.done.errors} con error`}
              </p>
            )}
            {commit.done && <Link className="button" href="/pacientes">Ver pacientes</Link>}
            <button className="button primary" disabled={committing || data.counts.nuevo === 0}>
              {committing ? "Importando…" : `Importar ${data.counts.nuevo} pacientes nuevos`}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
