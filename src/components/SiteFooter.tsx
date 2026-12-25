import Link from "next/link";

export default function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      {/* Al imprimir solo queda «Powered by Citadent». */}
      <p className="no-print">{`© ${year} Citadent. Todos los derechos reservados.`}</p>
      <p><span className="no-print">Citadent y su logotipo son marcas de sus titulares. </span>Powered by Citadent.</p>
      <nav className="no-print" aria-label="Enlaces legales">
        <Link href="/privacidad">Privacidad</Link>
        <Link href="/condiciones">Condiciones</Link>
        <Link href="/eliminar-datos">Eliminar mis datos</Link>
      </nav>
    </footer>
  );
}
