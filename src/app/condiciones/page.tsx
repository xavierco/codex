import type { Metadata } from "next";
import Link from "next/link";
import Brand from "@/components/Brand";

export const metadata: Metadata = {
  title: "Condiciones del servicio | Citadent",
  description: "Condiciones de uso de Citadent, plataforma web para odontólogos independientes.",
};

export default function CondicionesPage() {
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Condiciones del servicio</h1>
      <p className="muted">Última actualización: 23 de diciembre de 2026</p>

      <section>
        <h2>1. El servicio</h2>
        <p>Citadent es una plataforma web de agenda e historia clínica para odontólogos independientes. Está pensada para uso por profesionales de la odontología.</p>
      </section>

      <section>
        <h2>2. Responsabilidad del odontólogo</h2>
        <ul>
          <li>El odontólogo es responsable de los datos que registra sobre sus pacientes y de su exactitud.</li>
          <li>El odontólogo debe contar con el consentimiento de sus pacientes para tratar sus datos y para enviarles mensajes por WhatsApp.</li>
          <li>La historia clínica y las decisiones profesionales son responsabilidad exclusiva del odontólogo.</li>
        </ul>
      </section>

      <section>
        <h2>3. Fase piloto</h2>
        <p>El servicio se encuentra en pruebas (piloto). Puede cambiar, interrumpirse o tener fallos, y no se ofrece garantía de disponibilidad continua.</p>
      </section>

      <section>
        <h2>4. Uso aceptable</h2>
        <p>No se permite usar la plataforma para actividades ilícitas, para enviar mensajes no solicitados, para acceder a cuentas o datos de terceros, ni para intentar vulnerar su seguridad.</p>
      </section>

      <section>
        <h2>5. Suspensión</h2>
        <p>Citadent puede suspender o cerrar una cuenta que incumpla estas condiciones o que sea utilizada de forma abusiva.</p>
      </section>

      <section>
        <h2>6. Contacto</h2>
        <p>Para consultas sobre estas condiciones: <strong>contacto.citadent@gmail.com</strong>.</p>
      </section>

      <nav className="legal-links">
        <Link href="/privacidad">Política de privacidad</Link>
        <Link href="/eliminar-datos">Eliminar mis datos</Link>
        <Link href="/condiciones">Condiciones del servicio</Link>
      </nav>
    </main>
  );
}
