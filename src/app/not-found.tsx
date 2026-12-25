import Link from "next/link";
import Brand from "@/components/Brand";
import SoportePagina from "@/components/SoportePagina";

export default function NoEncontrada() {
  return (
    <>
      <main className="page narrow-page">
        <Brand />
        <h1>No encontramos esa página</h1>
        <Link href="/" className="button primary">Ir al inicio</Link>
      </main>
      <SoportePagina />
    </>
  );
}
