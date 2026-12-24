import type { Metadata } from "next";
import Link from "next/link";
import Brand from "@/components/Brand";
import SiteFooter from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Eliminar mis datos | Citadent",
  description: "Cómo dejar de recibir mensajes de WhatsApp y cómo pedir la eliminación de sus datos en Citadent.",
};

export default function EliminarDatosPage() {
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Eliminar mis datos</h1>
      <p className="muted">Última actualización: 23 de diciembre de 2026</p>

      <section>
        <h2>Dejar de recibir mensajes de WhatsApp</h2>
        <p>Puede dejar de recibir mensajes en cualquier momento de una de estas formas:</p>
        <ul>
          <li>Responda al mensaje con la palabra <strong>STOP</strong> o <strong>BAJA</strong>.</li>
          <li>Pulse el enlace <strong>“Dejar de recibir”</strong> que aparece en el mensaje.</li>
        </ul>
        <p>Después de la baja no recibirá más mensajes del consultorio por WhatsApp.</p>
      </section>

      <section>
        <h2>Pedir la eliminación de sus datos</h2>
        <p>Puede pedir la eliminación de sus datos de dos maneras:</p>
        <ul>
          <li>Directamente al consultorio donde recibe atención.</li>
          <li>
            Escribiendo a <strong>contacto.citadent@gmail.com</strong>, indicando el número de teléfono registrado y el nombre del consultorio.
          </li>
        </ul>
      </section>

      <section>
        <h2>Plazo de respuesta</h2>
        <p>Responderemos su solicitud en un plazo máximo de 30 días.</p>
      </section>

      <nav className="legal-links">
        <Link href="/privacidad">Política de privacidad</Link>
        <Link href="/condiciones">Condiciones del servicio</Link>
        <Link href="/eliminar-datos">Eliminar mis datos</Link>
      </nav>
      <SiteFooter />
    </main>
  );
}
