export const ANTECEDENTS: { key: string; label: string; alert?: boolean }[] = [
  { key: "alergia_anestesia", label: "Alergia a anestésicos", alert: true },
  { key: "alergia_penicilina", label: "Alergia a penicilina", alert: true },
  { key: "anticoagulantes", label: "Toma anticoagulantes o sangra mucho", alert: true },
  { key: "cardiopatia", label: "Problema del corazón", alert: true },
  { key: "hipertension", label: "Hipertensión", alert: true },
  { key: "diabetes", label: "Diabetes", alert: true },
  { key: "embarazo", label: "Embarazo", alert: true },
  { key: "bisfosfonatos", label: "Usa bisfosfonatos", alert: true },
  { key: "asma", label: "Asma" },
  { key: "epilepsia", label: "Epilepsia" },
  { key: "hepatitis", label: "Hepatitis" },
  { key: "vih", label: "VIH" },
  { key: "renal", label: "Enfermedad renal" },
  { key: "tiroides", label: "Tiroides" },
  { key: "fuma", label: "Fuma" },
];

export const PROCEDURES: { label: string; reason: string; treatment: string; indications: string }[] = [
  { label: "Valoración", reason: "Consulta de valoración", treatment: "Examen clínico intraoral y extraoral.", indications: "" },
  { label: "Limpieza", reason: "Control y limpieza", treatment: "Tartrectomía y profilaxis.", indications: "Cepillado tres veces al día y uso de hilo dental. Control en 6 meses." },
  { label: "Resina", reason: "Restauración", treatment: "Remoción de caries y restauración con resina. Diente:    Superficie:    ", indications: "Evitar pigmentos las primeras 24 horas. Consultar si hay dolor o la mordida se siente alta." },
  { label: "Extracción", reason: "Exodoncia", treatment: "Exodoncia bajo anestesia local. Diente:    ", indications: "Morder la gasa 30 minutos. No enjuagar ni escupir las primeras 24 horas. Dieta blanda y fría." },
  { label: "Endodoncia", reason: "Tratamiento de conducto", treatment: "Endodoncia. Diente:    Conductos:    ", indications: "Puede haber molestia al morder por unos días." },
  { label: "Urgencia", reason: "Dolor agudo", treatment: "Manejo de urgencia: ", indications: "" },
];

export const CONSENT_TEMPLATES: { key: string; title: string; body: string }[] = [
  {
    key: "general",
    title: "Consentimiento para atención odontológica",
    body: "Autorizo al odontólogo tratante a realizar el examen clínico y el tratamiento que me ha explicado. He entendido el diagnóstico, el procedimiento, las alternativas, los riesgos y los cuidados posteriores, y pude hacer preguntas. He informado mis enfermedades, alergias y medicamentos. Sé que puedo retirar este consentimiento antes del procedimiento.",
  },
  {
    key: "anestesia",
    title: "Consentimiento para anestesia local",
    body: "Autorizo la aplicación de anestesia local. Me explicaron que puede causar dolor o hematoma en el sitio de la inyección, adormecimiento prolongado, palpitaciones, mareo o, rara vez, reacciones alérgicas o lesión de un nervio. He informado mis alergias y enfermedades.",
  },
  {
    key: "exodoncia",
    title: "Consentimiento para extracción dental",
    body: "Autorizo la extracción del diente o dientes indicados. Me explicaron las alternativas y los riesgos: dolor, inflamación, sangrado, infección, alveolitis, fractura de raíz o hueso, daño a dientes vecinos, comunicación con el seno maxilar y alteración de la sensibilidad. Me comprometo a seguir los cuidados indicados.",
  },
  {
    key: "endodoncia",
    title: "Consentimiento para endodoncia",
    body: "Autorizo el tratamiento de conducto del diente indicado. Me explicaron las alternativas (incluida la extracción) y los riesgos: dolor posterior, fractura de instrumentos o del diente, perforación y fracaso que requiera repetir el tratamiento o extraer el diente. Sé que el diente necesitará una restauración definitiva.",
  },
];

export const DURATIONS = [20, 30, 45, 60, 90, 120];
