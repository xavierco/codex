/** Lo que el chat público puede contar de Citadent: solo funciones disponibles hoy, sin cifras ni fechas. */
import type { Entrada } from "./kb";
import { PRECIOS, SOY_IA_PUBLICO } from "./textos";

export const COMERCIAL: Entrada[] = [
  {
    id: "que_es",
    titulo: "Qué es Citadent",
    palabras: ["que es citadent", "que es esto", "para que sirve", "que hace", "de que se trata"],
    respuesta: "Citadent es una aplicación web para consultorios odontológicos: agenda, pacientes e historia clínica, caja y papeleo, desde el navegador del teléfono o la computadora. Está en etapa piloto en Venezuela. Si te interesa, escríbenos a contacto.citadent@gmail.com.",
  },
  {
    id: "funciones",
    titulo: "Funciones de Citadent",
    palabras: ["funciones", "que puedo hacer", "que incluye", "que ofrece", "caracteristicas", "agenda", "odontograma", "historia clinica", "inventario", "recordatorios"],
    respuesta: "1. Agenda de citas, con recordatorios por WhatsApp ya escritos que envías tú.\n2. Pacientes, historia clínica, odontograma, archivos y firmas de consentimiento.\n3. Cobros, gastos, tasa del BCV, papeleo y la relación del mes para el contador.",
  },
  {
    id: "empezar",
    titulo: "Cómo empezar",
    palabras: ["empezar", "comenzar", "registrarme", "crear cuenta", "crear una cuenta", "contratar", "me interesa", "probar", "probarlo", "demo", "inscribirme"],
    respuesta: "Citadent está en etapa piloto. Para empezar, escríbenos a contacto.citadent@gmail.com.",
  },
  {
    id: "privacidad",
    titulo: "Privacidad",
    palabras: ["privacidad", "mis datos", "datos de mis pacientes", "datos de los pacientes", "seguridad de los datos", "confidencial", "venden datos", "es seguro"],
    respuesta: "La historia clínica la registra y la ve solo el odontólogo, no la asistente. No vendemos datos; solo intervienen el proveedor de alojamiento, WhatsApp para mensajes, Resend para correos, Anthropic para el chat de soporte y Google Drive para las copias de seguridad cifradas. El detalle está en «Privacidad», al pie de la página.",
  },
  {
    id: "precios",
    titulo: "Precios",
    palabras: ["precio", "precios", "cuanto cuesta", "costo", "mensualidad", "gratis"],
    respuesta: PRECIOS,
  },
  {
    id: "es_persona",
    titulo: "Con quién hablas",
    palabras: ["eres una persona", "eres humano", "eres un robot", "eres real"],
    respuesta: SOY_IA_PUBLICO,
  },
];
