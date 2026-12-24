import type { Metadata } from "next";
import Link from "next/link";
import Brand from "@/components/Brand";
import SiteFooter from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Política de privacidad | Citadent",
  description: "Cómo Citadent trata los datos de odontólogos y pacientes, y cómo ejercer sus derechos.",
};

export default function PrivacidadPage() {
  return (
    <main className="page narrow-page">
      <Brand />
      <h1>Política de privacidad</h1>
      <p className="muted">Última actualización: 23 de diciembre de 2026</p>

      <section>
        <h2>1. Quiénes somos</h2>
        <p>Citadent es una plataforma web para odontólogos independientes. Actualmente se encuentra en fase piloto en Venezuela.</p>
      </section>

      <section>
        <h2>2. Qué datos tratamos</h2>
        <ul>
          <li>Datos de las cuentas de los odontólogos (nombre, usuario y contraseña cifrada).</li>
          <li>Datos de los pacientes que el odontólogo registra: nombre, teléfono y citas.</li>
          <li>Datos clínicos (historia clínica): los registra únicamente el odontólogo y se guardan cifrados en tránsito en servidores de Hostinger.</li>
        </ul>
      </section>

      <section>
        <h2>3. Finalidad</h2>
        <ul>
          <li>Gestionar la agenda del consultorio.</li>
          <li>Enviar recordatorios de citas.</li>
          <li>Llevar la historia clínica del consultorio.</li>
        </ul>
      </section>

      <section>
        <h2>4. Mensajes por WhatsApp</h2>
        <ul>
          <li>Solo se envían a pacientes que hayan dado su consentimiento.</li>
          <li>Contienen el nombre de pila, la fecha y hora de la cita y el nombre del consultorio. Nunca contienen información clínica.</li>
          <li>Se envían mediante la API de WhatsApp Business de Meta.</li>
          <li>El paciente puede dejar de recibirlos respondiendo <strong>STOP</strong> o <strong>BAJA</strong>, o pulsando “Dejar de recibir”. A partir de ese momento no recibirá más mensajes.</li>
        </ul>
      </section>

      <section>
        <h2>5. Compartición de datos</h2>
        <p>No vendemos ni compartimos datos con terceros, salvo con Meta (WhatsApp), para entregar los mensajes, y con el proveedor de alojamiento, para mantener el servicio.</p>
      </section>

      <section>
        <h2>6. Conservación</h2>
        <p>Los datos se conservan mientras la cuenta del consultorio esté activa o mientras sea necesario para la finalidad descrita. Al pedir la supresión, se eliminan según lo indicado en la página de eliminación de datos.</p>
      </section>

      <section>
        <h2>7. Sus derechos</h2>
        <p>Puede solicitar acceso, rectificación y supresión de sus datos escribiendo a <strong>contacto.citadent@gmail.com</strong>.</p>
      </section>

      <section>
        <h2>8. Contacto</h2>
        <p>Para cualquier consulta sobre esta política: <strong>contacto.citadent@gmail.com</strong>.</p>
      </section>

      <nav className="legal-links">
        <Link href="/condiciones">Condiciones del servicio</Link>
        <Link href="/eliminar-datos">Eliminar mis datos</Link>
        <Link href="/privacidad">Política de privacidad</Link>
      </nav>
      <SiteFooter />
    </main>
  );
}
