import { bloques } from "@/lib/support/forma";

/** Los botones y menús, que van entre «», en negrita. */
const negritas = (t: string) => t.split(/(«[^»]*»)/).map((parte, i) => (i % 2 ? <strong key={i}>{parte}</strong> : parte));

/** Entrada, lista de pasos y pregunta aparte. Todo es texto: React lo escapa. */
export default function TextoChat({ texto }: { texto: string }) {
  return (
    <>
      {bloques(texto).map((b, i) =>
        "pasos" in b ? (
          <ol key={i} start={b.desde}>{b.pasos.map((p, j) => <li key={j}>{negritas(p)}</li>)}</ol>
        ) : (
          <p key={i}>{negritas(b.texto)}</p>
        ),
      )}
    </>
  );
}
