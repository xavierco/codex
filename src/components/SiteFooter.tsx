import Link from "next/link";

export default function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <p>{`© ${year} Citadent. Todos los derechos reservados.`}</p>
      <p>Citadent y su logotipo son marcas de sus titulares. Powered by Citadent.</p>
      <nav aria-label="Enlaces legales">
        <Link href="/privacidad">Privacidad</Link>
        <Link href="/condiciones">Condiciones</Link>
        <Link href="/eliminar-datos">Eliminar mis datos</Link>
      </nav>
    </footer>
  );
}
