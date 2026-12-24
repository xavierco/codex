/** Guía de ayuda en español. Cada respuesta describe solo lo que hace la app. */
export type Entrada = { id: string; titulo: string; palabras: string[]; respuesta: string };

export const KB: Entrada[] = [
  {
    id: "agendar",
    titulo: "Agendar una cita",
    palabras: ["agendar", "agendo", "agenda una cita", "nueva cita", "crear cita", "reservar", "programar cita"],
    respuesta: "1. Abre «Citas» y elige el día.\n2. Pulsa un horario libre (mira «Disponibilidad del día»).\n3. Elige el paciente, el motivo y la duración.\n4. Guarda la cita.",
  },
  {
    id: "disponibilidad",
    titulo: "Ver horas libres",
    palabras: ["horas libres", "hora libre", "disponibilidad", "horario libre", "ver horas", "huecos"],
    respuesta: "En «Citas» aparece «Disponibilidad del día» con las horas libres según el horario de la clínica. Las horas ocupadas no se pueden elegir.",
  },
  {
    id: "reprogramar",
    titulo: "Reprogramar una cita",
    palabras: ["reprogramar", "reprograme", "cambiar la cita", "cambiar de hora", "mover cita", "cambiar fecha", "cambiar la hora"],
    respuesta: "1. Abre la cita en «Citas».\n2. Pulsa «Reprogramar».\n3. Elige el nuevo día y hora libres y guarda.\nSi el paciente tenía recordatorio, la cita nueva genera su propio recordatorio.",
  },
  {
    id: "estados",
    titulo: "Estados de la cita",
    palabras: ["estado", "estados", "pendiente", "confirmada", "en sala", "atendida", "no asistio", "cancelada"],
    respuesta: "Una cita puede estar en: Pendiente, Confirmada, En camino, En sala, Atendida, No asistió o Cancelada.\nLos cambios se hacen desde la propia cita.",
  },
  {
    id: "botones",
    titulo: "Confirmó, En camino y No viene",
    palabras: ["confirmo", "en camino", "no viene", "boton", "botones", "confirmar cita"],
    respuesta: "En la cita puedes usar los botones «Confirmó», «En camino» y «No viene» para dejar registrado lo que pasó con el paciente.",
  },
  {
    id: "recordatorios",
    titulo: "Recordatorios por WhatsApp",
    palabras: ["recordatorio", "recordatorios", "whatsapp", "wasap", "mensaje automatico", "aviso al paciente"],
    respuesta: "El sistema envía recordatorios por WhatsApp solo a los pacientes que aceptaron recibirlos. No tienes que enviarlos a mano.",
  },
  {
    id: "dejar_recibir",
    titulo: "Dejar de recibir recordatorios",
    palabras: ["dejar de recibir", "dejo de recibir", "darse de baja", "no quiero recordatorios", "no quiero mensajes", "baja de recordatorios"],
    respuesta: "Si un paciente ya no quiere recibir mensajes, usa «Dejar de recibir» en su ficha. Desde ese momento no se le envían recordatorios.",
  },
  {
    id: "respuestas_revisar",
    titulo: "Respuestas por revisar",
    palabras: ["respuestas por revisar", "revisar respuestas", "respuesta del paciente", "respondio", "respuesta de whatsapp"],
    respuesta: "Cuando un paciente responde a un recordatorio que el sistema no pudo interpretar, aparece en «Respuestas por revisar». Ábrela y decide la acción a tomar con la cita.",
  },
  {
    id: "crear_paciente",
    titulo: "Crear un paciente",
    palabras: ["crear paciente", "nuevo paciente", "agregar paciente", "registrar paciente", "anadir paciente"],
    respuesta: "1. Abre «Pacientes».\n2. Pulsa para crear un paciente nuevo.\n3. Escribe nombre, documento y datos de contacto, y guarda.",
  },
  {
    id: "importar_exportar",
    titulo: "Importar y exportar pacientes",
    palabras: ["importar", "exportar", "excel", "csv", "plantilla", "hoja de calculo"],
    respuesta: "En «Pacientes» puedes descargar la plantilla (Excel o CSV), llenarla e importarla de nuevo. También puedes exportar la lista de pacientes en Excel o CSV.",
  },
  {
    id: "respaldo",
    titulo: "Respaldo de datos",
    palabras: ["respaldo", "copia de seguridad", "backup", "copia de los datos", "revisar respaldo"],
    respuesta: "Si ves el aviso «Revisar respaldo», significa que hace tiempo no se guarda una copia de los datos. Ve a «Ajustes» y revisa la configuración del respaldo.",
  },
  {
    id: "contrasena",
    titulo: "Contraseña olvidada",
    palabras: ["contrasena", "clave olvidada", "olvide", "olvide mi clave", "recuperar acceso", "no puedo entrar"],
    respuesta: "1. En la pantalla de ingreso, usa la opción para recuperar el acceso.\n2. Si tienes el código de recuperación, escríbelo y pon una contraseña nueva.\nSi no lo tienes, pide ayuda al odontólogo de la clínica.",
  },
  {
    id: "codigo_recuperacion",
    titulo: "Código de recuperación",
    palabras: ["codigo de recuperacion", "codigo recuperacion", "codigo de rescate", "recuperacion"],
    respuesta: "El código de recuperación se crea desde «Ajustes», pidiendo la contraseña actual. Guárdalo en un lugar seguro: sirve para recuperar la cuenta si olvidas la contraseña.",
  },
  {
    id: "recordar_equipo",
    titulo: "Recordar este equipo",
    palabras: ["recordar equipo", "recordar este equipo", "no pedir clave", "no me pida", "mantener sesion", "no cerrar sesion"],
    respuesta: "Al ingresar puedes marcar «Recordar este equipo» para no tener que escribir la contraseña cada vez. Úsalo solo en computadores de confianza.",
  },
  {
    id: "tema",
    titulo: "Cambiar el tema",
    palabras: ["cambiar tema", "tema crema", "tema azul", "azul", "crema", "color", "colores"],
    respuesta: "La aplicación tiene un solo diseño; no hay que cambiar de tema.",
  },
  {
    id: "instalar",
    titulo: "Instalar la app en el teléfono",
    palabras: ["instalar", "instalar app", "pantalla de inicio", "celular", "telefono", "movil", "aplicacion en el telefono"],
    respuesta: "Abre la aplicación en el navegador del teléfono y busca la opción de añadir o instalar en la pantalla de inicio que aparece en el menú del navegador.",
  },
  {
    id: "cerrar_sesion",
    titulo: "Cerrar sesión",
    palabras: ["cerrar sesion", "salir de la cuenta", "desconectar", "salir de la app"],
    respuesta: "Pulsa el botón «Salir» (icono de flecha saliendo): arriba a la derecha en el teléfono, y abajo en el menú lateral en el computador. Así la sesión queda cerrada en ese equipo.",
  },
  {
    id: "caja",
    titulo: "Caja y pagos",
    palabras: ["caja", "pago", "pagos", "cobrar", "cobro", "cobre", "abono", "saldo"],
    respuesta: "En «Caja» ves lo recibido hoy, lo que está por cobrar y los cobros del último mes, registras cobros y gastos, y guardas la tasa del BCV del día (con el botón «Traer del BCV»).",
  },
  {
    id: "papeleo",
    titulo: "Papeleo del consultorio",
    palabras: ["papeleo", "obligaciones", "declaracion", "impuestos", "tramites", "documentos del consultorio"],
    respuesta: "En «Papeleo» están las fechas pendientes del consultorio (puedes agregar las propuestas o guardar las tuyas), los documentos del consultorio y la «Relación del mes para el contador». Cuando cumplas una fecha, pulsa «Ya lo hice».",
  },
];

/** Minúsculas, sin acentos ni signos; espacios simples. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const UMBRAL = 2;
const NO_SE = "No encontré una respuesta clara para eso. Pulsa «Hablar con una persona» y el equipo te ayudará.";

/** Busca la guía más parecida a la pregunta: palabra clave = 2 puntos, palabra del título = 1 punto. */
export function buscarRespuesta(pregunta: string): { respuesta: string; ids: string[]; confianza: "alta" | "baja" } {
  const q = ` ${normalizar(pregunta)} `;
  const puntuadas = KB.map((e) => {
    let puntos = 0;
    for (const palabra of e.palabras) {
      const p = normalizar(palabra);
      if (p && q.includes(` ${p}`)) puntos += 2;
    }
    for (const t of normalizar(e.titulo).split(" ")) {
      if (t.length >= 4 && q.includes(` ${t}`)) puntos += 1;
    }
    return { e, puntos };
  })
    .filter((x) => x.puntos >= UMBRAL)
    .sort((a, b) => b.puntos - a.puntos);

  if (puntuadas.length === 0) return { respuesta: NO_SE, ids: [], confianza: "baja" };
  return {
    respuesta: puntuadas[0].e.respuesta,
    ids: puntuadas.slice(0, 2).map((x) => x.e.id),
    confianza: "alta",
  };
}
