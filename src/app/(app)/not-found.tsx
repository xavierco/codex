import Link from "next/link";

/** Dentro de la app: queda el menú y el soporte. */
export default function NoEncontradaEnLaApp() {
  return (
    <section className="card">
      <h2>No encontramos esa página</h2>
      <p>Puede que se haya borrado o que el enlace esté mal.</p>
      <Link href="/" className="button primary">Ir a la agenda</Link>
    </section>
  );
}
