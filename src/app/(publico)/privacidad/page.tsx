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
      <p className="muted">Última actualización: 26 de diciembre de 2026</p>

      <section>
        <h2>1. Quiénes somos</h2>
        <p>Citadent es una plataforma web para odontólogos independientes. Actualmente se encuentra en fase piloto en Venezuela.</p>
      </section>

      <section>
        <h2>2. Qué datos tratamos</h2>
        <ul>
          <li>Datos de las cuentas de los odontólogos (nombre, usuario y contraseña cifrada).</li>
          <li>De cada cuenta: el teléfono móvil y el correo de su titular; si acepta avisos por WhatsApp, la fecha y el texto que aceptó; y las conversaciones y solicitudes de soporte.</li>
          <li>De los médicos y asistentes que el consultorio agregue: nombre, especialidad (solo médicos) y, si tienen usuario, su correo y su teléfono, para enviarles la invitación y los avisos.</li>
          <li>Datos de los pacientes que el odontólogo registra: nombre, teléfono y citas.</li>
          <li>Datos clínicos (historia clínica): los registra únicamente el odontólogo y se guardan cifrados en tránsito en servidores de Hostinger.</li>
          <li>Archivos que el consultorio adjunte, como radiografías y fotos de historias en papel; no se envían a servicios de inteligencia artificial.</li>
          <li>En el chat sin ingreso se guarda una huella de la dirección IP para limitar abusos.</li>
          <li>Si algo falla en la aplicación, un registro técnico (la pantalla, un código del error, la versión, la fecha y hora, cuántas veces y el identificador interno del usuario y del consultorio), sin datos de pacientes ni lo que se haya escrito; cada entrada se borra 90 días después de la última vez que ocurrió.</li>
        </ul>
      </section>

      <section>
        <h2>3. Finalidad</h2>
        <ul>
          <li>Gestionar la agenda del consultorio.</li>
          <li>Enviar recordatorios de citas.</li>
          <li>Llevar la historia clínica del consultorio.</li>
          <li>Recuperar el acceso a la cuenta y avisar sobre las solicitudes de soporte.</li>
        </ul>
      </section>

      <section>
        <h2>4. Mensajes por WhatsApp</h2>
        <ul>
          <li>Solo se envían a pacientes que hayan dado su consentimiento.</li>
          <li>Contienen el nombre de pila, la fecha y hora de la cita y el nombre del consultorio. Nunca contienen información clínica.</li>
          <li>Se envían por WhatsApp: mediante la API de WhatsApp Business de Meta o desde el número del consultorio vinculado con WhatsApp Web.</li>
          <li>Si el consultorio habilita el <strong>Asistente IA de WhatsApp</strong>, los mensajes se procesan mediante un proveedor externo de inteligencia artificial (Anthropic), únicamente para gestionar citas y responder consultas del consultorio. Para ello pueden enviarse el texto que escriba el paciente, su nombre, sexo registrado, documento parcialmente oculto y citas. Lo que el paciente escriba en el chat (por ejemplo su cédula o un síntoma) se procesa tal como lo escribe. No se envían la historia clínica ni los archivos.</li>
          <li>El paciente puede dejar de recibirlos respondiendo <strong>STOP</strong> o <strong>BAJA</strong>, o pulsando “Dejar de recibir”. A partir de ese momento no recibirá más mensajes.</li>
        </ul>
      </section>

      <section>
        <h2>5. Compartición de datos</h2>
        <p>No vendemos ni compartimos datos con terceros, salvo con Meta (WhatsApp), para entregar los mensajes, y con el proveedor de alojamiento, para mantener el servicio. También con Resend, para enviar correos, y con Anthropic, que procesa las preguntas del chat de soporte y, solo si el consultorio habilita el Asistente IA de WhatsApp, los mensajes de ese chat. Y con Google Drive, donde se guardan las copias de seguridad cifradas.</p>
      </section>

      <section>
        <h2>6. Conservación</h2>
        <p>Los datos se conservan mientras la cuenta del consultorio esté activa o mientras sea necesario para la finalidad descrita. Al pedir la supresión, se eliminan según lo indicado en la página de eliminación de datos.</p>
        <p>Las conversaciones de soporte sin actividad en 30 días se borran. Las solicitudes se conservan mientras exista la cuenta.</p>
        <p>Hacemos copias de seguridad diarias. Se guardan en nuestro servidor, con acceso restringido, y una copia cifrada en Google Drive; Google no puede leer su contenido.</p>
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
