/** Guía de ayuda en español. Cada respuesta describe solo lo que hace la app; lo que va entre «» existe tal cual en pantalla. */
/** alternativa: cómo seguir trabajando si eso falla. Solo caminos que existen y no duplican cobros, saltan firmas ni borran nada. */
/** asistente: lo que se le dice a ella cuando no ve o no puede lo mismo que el odontólogo. */
/** asistencial: lo que se le dice al médico Asistencial cuando no ve lo mismo. */
import type { Role } from "../core";
export type Entrada = { id: string; titulo: string; palabras: string[]; respuesta: string; alternativa?: string; asistente?: string; asistencial?: string };

export const KB: Entrada[] = [
  {
    id: "agendar",
    titulo: "Agendar una cita",
    palabras: ["agendar", "agendo", "agenda una cita", "nueva cita", "crear cita", "creo cita", "crear una cita", "creo una cita", "hago una cita", "poner una cita", "dar una cita", "reservar", "programar cita"],
    respuesta: "1. En «Agenda», toca el día y pulsa «Nueva cita».\n2. Busca al paciente con «Buscar», o regístralo en «Paciente nuevo».\n3. Elige fecha, hora y duración, y pulsa «Agendar».\n«Disponibilidad del día» muestra las horas libres; si dice «Choca con la cita de…», elige otra.",
  },
  {
    id: "disponibilidad",
    titulo: "Ver horas libres",
    palabras: ["horas libres", "hora libre", "disponibilidad", "horario libre", "ver horas", "huecos"],
    respuesta: "Al crear o reprogramar una cita aparece «Disponibilidad del día» con las horas libres según el «Horario de atención» (en «Ajustes», lo cambia el odontólogo). En «Agenda», pulsa «Nueva cita» y elige la fecha.",
  },
  {
    id: "reprogramar",
    titulo: "Reprogramar una cita",
    palabras: ["reprogramar", "reprograme", "cambiar la cita", "cambiar de hora", "mover cita", "cambiar fecha", "cambiar la hora"],
    respuesta: "1. En «Agenda», toca el día y pulsa «Reprogramar cita».\n2. Elige uno de los «Horarios libres» o escribe fecha y hora, y pulsa «Guardar nuevo horario».\n3. Avisa con «Avisar por WhatsApp».\nUna cita atendida, en sala o en camino no se puede reprogramar.",
  },
  {
    id: "estados",
    titulo: "Estados de la cita",
    palabras: ["estado", "estados", "pendiente", "confirmada", "en sala", "atendida", "no asistio", "cancelada", "llego", "marcar atendida"],
    respuesta: "Una cita puede estar Pendiente, Confirmada, En camino, En sala, Atendida, No asistió, Cancelada o Reprogramada. Se cambia con los botones de la cita: «Confirmó», «En camino», «Llegó», «Canceló», «Marcar atendida» (con el paciente en sala) y «No asistió» (sale cuando ya pasó la hora). Lo demás, como «Quitar confirmación» o «Deshacer llegada», está en «Más».",
  },
  {
    id: "botones",
    titulo: "Confirmó, En camino y Canceló",
    palabras: ["confirmo", "en camino", "no viene", "cancelo", "boton", "botones", "confirmar cita"],
    respuesta: "En la cita, «Confirmó» y «En camino» anotan lo que dijo el paciente, y «Canceló» la cancela. Búscala en «Agenda» y toca el botón que corresponda.",
  },
  {
    id: "tu_manana",
    titulo: "Tu mañana: repasar el día siguiente",
    palabras: ["tu manana", "citas de manana", "repasar el dia", "llegaron", "sin nueva cita", "dia siguiente"],
    respuesta: "En «Agenda» pulsa «Tu mañana». Ahí ves «Por enviar ahora», las citas con los mismos botones de la Agenda, «¿Llegaron?» (marca «Llegó» o «No asistió») y «Sin nueva cita» para quien faltó.",
  },
  {
    id: "recordatorios",
    titulo: "Recordatorios por WhatsApp",
    palabras: ["recordatorio", "recordatorios", "whatsapp", "wasap", "mensaje automatico", "aviso al paciente", "avisar al paciente", "enviar ahora"],
    respuesta: "Citadent no los envía solo: te avisa cuáles tocan (un día antes y 2 horas antes) y los envías tú.\n1. En «Agenda», pulsa «Enviar ahora».\n2. Pulsa «Enviar recordatorio»: se abre WhatsApp con el mensaje escrito; revísalo y envíalo.\nTambién puedes hacerlo desde la cita; para repetirlo, «Repetir». Si no sale el botón, «Más» dice por qué. «Aceptó WhatsApp» púlsalo solo cuando el paciente haya aceptado.",
    alternativa: "abre la ficha del paciente en «Pacientes», mira su teléfono y escríbele tú desde WhatsApp.",
  },
  {
    id: "dejar_recibir",
    titulo: "Paciente que no quiere más mensajes",
    palabras: ["dejar de recibir", "dejo de recibir", "darse de baja", "no quiero recordatorios", "no quiero mensajes", "baja de recordatorios", "no quiere mensajes"],
    respuesta: "1. Abre su ficha en «Pacientes» y pulsa «Editar datos».\n2. Desmarca «Acepta recibir mensajes por WhatsApp sobre sus citas».\n3. Pulsa «Guardar cambios».\nEn «Seguimiento» también está «No escribirle más».",
  },
  {
    id: "respuestas_revisar",
    titulo: "Respuestas de pacientes por WhatsApp",
    palabras: ["respuestas por revisar", "revisar respuestas", "respuesta del paciente", "respondio", "respuesta de whatsapp"],
    respuesta: "Recepción atiende lo que escriben los pacientes directamente desde el WhatsApp del consultorio. Si el paciente pide un cambio, búscalo en «Agenda» y actualiza su cita.",
  },
  {
    id: "seguimiento",
    titulo: "Seguimiento de pacientes sin control",
    palabras: ["seguimiento", "sin control", "control reciente", "invitar a control", "pacientes que no vuelven", "hace meses"],
    respuesta: "En «Agenda» pulsa «Seguimiento»: «Sin control reciente» lista quién lleva 6, 12 o 24 meses sin venir. Usa «Invitar a control» (si aceptó WhatsApp), llama o pulsa «Dar cita».",
  },
  {
    id: "crear_paciente",
    titulo: "Crear un paciente",
    palabras: ["crear paciente", "nuevo paciente", "agregar paciente", "registrar paciente", "anadir paciente"],
    respuesta: "1. En «Pacientes», pulsa «Nuevo paciente».\n2. Escribe el nombre, elige en «Documento» V, E o Pasaporte, y pon el número y el teléfono.\n3. Pulsa «Guardar paciente».\nSi dice que ya existe un paciente con ese documento, búscalo en la lista.",
  },
  {
    id: "editar_paciente",
    titulo: "Buscar o editar un paciente",
    palabras: ["buscar paciente", "editar paciente", "editar datos", "corregir datos", "cambiar telefono", "representante", "ficha provisional"],
    respuesta: "1. En «Pacientes», escribe nombre, cédula o teléfono y pulsa «Buscar».\n2. Abre la ficha y pulsa «Editar datos».\n3. Cambia lo necesario y pulsa «Guardar cambios».",
  },
  {
    id: "importar_exportar",
    titulo: "Importar y exportar pacientes",
    palabras: ["importar", "exportar", "excel", "csv", "plantilla", "hoja de calculo"],
    respuesta: "Solo el odontólogo, en «Ajustes», en «Importar y exportar pacientes».\n1. Pulsa «Importar», baja «Descargar plantilla Excel» y llénala.\n2. Elige el archivo y pulsa «Revisar archivo»; luego confirma la importación (máximo 2000 pacientes y 2 MB).\nPara sacar la lista usa «Exportar Excel» o «Exportar CSV».",
  },
  {
    id: "precios_excel",
    titulo: "Importar y exportar la lista de precios",
    palabras: ["lista de precios", "importar la lista de precios", "exportar la lista de precios", "importar precios", "exportar precios", "importar mis precios", "subir precios", "cargar precios", "precios en excel", "precios desde excel", "plantilla de precios"],
    respuesta: "Solo el odontólogo o un Admin, en «Ajustes», en «Lista de precios». La lista es en dólares y al importar no se quita ningún tratamiento.\n1. Pulsa «Importar» y usa tu Excel o CSV, o llena el de «Descargar plantilla».\n2. Pulsa «Revisar archivo», comprueba las columnas y la vista previa, y pulsa «Guardar».\n3. Para sacar la lista usa «Exportar Excel» o «Exportar CSV».",
    asistente: "La lista de precios la importa o exporta el odontólogo o un Admin.",
    asistencial: "La lista de precios la importa o exporta el odontólogo o un Admin.",
  },
  {
    id: "medicos",
    titulo: "Varios médicos en el consultorio",
    palabras: ["medico", "medicos", "doctor", "doctora", "doctores", "otro odontologo", "atendido por", "especialista", "asistencial", "rol admin", "invitacion", "clave temporal", "reenviar"],
    respuesta: "En «Usuarios» (lo hace el odontólogo o un Admin; en el teléfono se abre desde arriba en «Ajustes»):\n1. «Agregar persona», elige «Médico admin» o «Médico asistencial», llena trato, nombre, especialidad, usuario, correo y teléfono móvil (todos obligatorios) y pulsa «Agregar médico».\n2. Le llega al correo una clave temporal (48 horas) para su primer ingreso, donde crea su contraseña; si venció o el correo estaba mal, «Reenviar invitación».\n3. En cada persona: «Editar o cambiar rol», «Dar contraseña temporal», «Desactivar» o «Reactivar», y «Darle usuario» a quien solo estaba en la lista.\n«Admin» ve y administra todo; «Asistencial» solo lo clínico, sin montos.",
    asistente: "La lista de médicos la maneja el odontólogo en «Usuarios». Si hay más de uno, al agendar eliges el «Médico» y al cobrar, «Atendido por».",
    asistencial: "La lista de médicos la maneja el odontólogo o un Admin en «Usuarios». Si hay más de uno, al agendar eliges el «Médico»; lo que escribes queda a tu nombre.",
  },
  {
    id: "remisiones",
    titulo: "Remitir un paciente a otro médico",
    palabras: ["remision", "remisiones", "remitir", "remito", "referir", "interconsulta"],
    respuesta: "Con más de un médico en la lista:\n1. En la ficha del paciente, abre «Remitir a otro médico».\n2. Elige quién remite, a quién y el motivo, y pulsa «Guardar remisión».\n3. Pulsa «Agendar cita» cuando corresponda.",
    asistente: "Las remisiones las crea un médico. Las que están por agendar salen en «Agenda»: pulsa «Ver» y luego «Agendar cita».",
  },
  {
    id: "historia",
    titulo: "Historia clínica y evoluciones",
    palabras: ["historia", "historia clinica", "evolucion", "antecedentes", "alergias", "nota aclaratoria", "diagnostico", "corregir evolucion"],
    respuesta: "Solo el odontólogo, en la ficha del paciente («Historia»).\n1. «Antecedentes médicos»: márcalos y pulsa «Guardar antecedentes».\n2. «Nueva evolución»: llena los campos y pulsa «Guardar en la historia».\nUna evolución guardada no se edita: usa «Agregar nota aclaratoria».",
  },
  {
    id: "historia_papel",
    titulo: "Pasar la historia en papel",
    palabras: ["historia en papel", "en papel", "hojas", "escanear", "escaner", "digitalizar", "historia vieja", "foto de la historia"],
    respuesta: "El odontólogo y los médicos.\n1. En la ficha del paciente, pulsa «Historia en papel».\n2. Pulsa «Elegir fotos, PDF o Excel», que en el teléfono también ofrece la cámara y en la computadora acepta que arrastres archivos.\n3. Pulsa «Guardar».\nPuedes elegir varios; el Excel (.xlsx o .xls, sin macros, hasta 8 MB) se guarda tal cual, se baja con «Descargar» y no se importa. Antes de guardar puedes reordenar, girar, repetir o borrar. Si se corta la conexión, pulsa «Reintentar»: no se pierde nada mientras no cierres la pantalla.\nSi quedó en el paciente equivocado, ábrela, pulsa «Anular esta carga», escribe el motivo y «Anular carga»: no se borra y queda en «Ver anuladas».",
    asistente: "Puedes subirla, pero no verla.\n1. En la ficha del paciente, pulsa «Subir historia en papel».\n2. Pulsa «Elegir fotos, PDF o Excel», y ordena, gira o borra lo que haga falta.\n3. Pulsa «Guardar».\nDespués de guardar no se puede abrir, descargar ni borrar: revisa antes que sea el paciente correcto, y si te equivocaste avisa a un médico, que puede anularla.",
    alternativa: "sube las fotos una por una en «Archivos», en la ficha del paciente.",
  },
  {
    id: "odontograma",
    titulo: "Odontograma",
    palabras: ["odontograma", "diente", "dientes", "caries", "temporales", "permanentes"],
    respuesta: "1. En la ficha del paciente, abre «Odontograma».\n2. Elige «Permanentes» o «Temporales» y toca el diente.\n3. Marca «Diente completo» o una zona, y luego la condición.\nSolo lo ve el odontólogo.",
  },
  {
    id: "periodontograma",
    titulo: "Periodontograma",
    palabras: ["periodontograma", "periodontal", "periodoncia", "sondaje", "bolsa", "encias", "furca", "recesion"],
    respuesta: "Solo el odontólogo. Está en prueba: valida los resultados con tu criterio clínico.\n1. En la ficha del paciente, abre «Periodontograma» y pulsa «Nueva revisión».\n2. Toca el número de cada sondaje; el borrador se guarda solo.\n3. Pulsa «Cerrar y firmar» cuando termines.\nCerrada ya no se modifica: las correcciones van como nota aclaratoria.",
  },
  {
    id: "archivos",
    titulo: "Fotos, radiografías y PDF del paciente",
    palabras: ["archivo", "archivos", "radiografia", "foto", "fotos", "pdf", "subir archivo"],
    respuesta: "1. En la ficha del paciente, abre «Archivos».\n2. Elige la foto o el PDF y el tipo, y pulsa «Subir archivo».\nAdmite JPG, PNG, WEBP o PDF de hasta 8 MB; solo el odontólogo.",
    alternativa: "sube el archivo desde otro equipo (otro teléfono o una computadora), en la ficha del paciente, en «Archivos».",
  },
  {
    id: "consentimiento",
    titulo: "Consentimiento y firmas",
    palabras: ["consentimiento", "firma", "firmar", "firmas"],
    respuesta: "1. En la ficha, abre «Firmas» y ve a «Nuevo consentimiento».\n2. Elige el tipo, revisa el texto y que firme en el recuadro («Borrar firma» para repetir).\n3. Pulsa «Guardar firma».\nNo se puede cambiar después; si es menor firma su representante.",
  },
  {
    id: "respaldo",
    titulo: "Copias de seguridad",
    palabras: ["respaldo", "respaldan", "copia de seguridad", "copias de seguridad", "backup", "copia de los datos"],
    respuesta: "De las copias de seguridad se encarga Citadent en el servidor; no tienes que configurar nada.",
  },
  {
    id: "llamar",
    titulo: "El botón «Llamar» no hace nada",
    palabras: ["no me deja llamar", "no puedo llamar", "boton de llamar", "boton llamar", "no llama", "llamar no funciona", "no hace la llamada"],
    respuesta: "En el teléfono, «Llamar» es el icono junto al nombre; dentro del navegador de otra app (por ejemplo, Telegram) no se puede llamar.\n1. Abre Citadent en Chrome o Safari y pulsa «Llamar».\n2. O abre «Más», pulsa «Copiar número» y pégalo en el teléfono.\nEn un computador no sale «Llamar»: el número está escrito en la cita.",
    alternativa: "abre «Más», pulsa «Copiar número» y márcalo en el teléfono.",
  },
  {
    id: "contrasena",
    titulo: "Contraseña olvidada",
    palabras: ["contrasena", "clave olvidada", "olvide", "olvide mi clave", "recuperar acceso", "no puedo entrar"],
    respuesta: "1. En la pantalla de ingreso, pulsa «Olvidé mi usuario o contraseña» (o «Olvidé mi contraseña»).\n2. Usa tu correo o tu código de recuperación y pon una contraseña nueva.\nSi no te llega el correo o no puedes entrar, el odontólogo o un Admin puede darte una temporal en «Usuarios» (al dueño nadie se la puede dar).\nCon una clave temporal, la app te pide crear tu contraseña antes de entrar.",
  },
  {
    id: "clave_temporal",
    titulo: "Dar una contraseña temporal",
    palabras: ["contrasena temporal", "dar contrasena temporal", "no le llega el correo", "no le llego el correo", "no puede entrar", "olvido su contrasena"],
    respuesta: "Solo el odontólogo o un Admin, para otra persona:\n1. En «Usuarios», busca a la persona y abre «Dar contraseña temporal».\n2. Confirma con el botón «Dar contraseña temporal», pulsa «Copiar» y entrégasela solo a esa persona.\nSirve una vez y vence en 24 horas. Su contraseña anterior deja de servir, se cierran sus sesiones, se le avisa y queda registrado quién la dio; entrar con ella no confirma su correo.",
    asistente: "Si no puedes entrar, pide al odontólogo o a un Admin una contraseña temporal.",
    asistencial: "Si no puedes entrar, pide al odontólogo o a un Admin una contraseña temporal.",
  },
  {
    id: "cambiar_contrasena",
    titulo: "Cambiar tu contraseña o tu correo",
    palabras: ["cambiar contrasena", "cambiar mi contrasena", "cambiar clave", "mi cuenta", "registrar correo", "confirmar correo"],
    respuesta: "En «Ajustes» → «Mi cuenta»:\n1. «Cambiar mi contraseña»: actual, nueva dos veces y «Cambiar contraseña».\n2. «Correo para recuperar la cuenta» (si aparece): «Enviar código», escríbelo y pulsa «Confirmar correo».",
  },
  {
    id: "codigo_recuperacion",
    titulo: "Código de recuperación",
    palabras: ["codigo de recuperacion", "codigo recuperacion", "codigo de rescate", "recuperacion"],
    respuesta: "Solo el odontólogo: «Ajustes» → «Mi cuenta» → «Código de recuperación» → «Generar código». Anótalo fuera de la computadora: se muestra una vez, sirve una vez y anula el anterior.",
  },
  {
    id: "usuarios",
    titulo: "Usuarios y asistentes",
    palabras: ["asistente", "usuarios", "agregar asistente", "agregar persona", "desactivar", "reactivar", "permisos", "crear usuario", "invitacion"],
    respuesta: "Solo el odontólogo o un Admin, en «Usuarios» (en el teléfono se abre desde arriba en «Ajustes»).\n1. «Agregar persona» → «Asistente»: llena trato, nombre y apellido, usuario, correo y teléfono móvil (todos obligatorios) y pulsa «Agregar asistente».\n2. Le llega al correo una clave temporal para su primer ingreso, donde solo crea su contraseña.\n3. En su nombre puedes «Editar», «Reenviar invitación» (antes de que entre, para corregir correo y teléfono), «Dar contraseña temporal», «Desactivar» o «Reactivar».\nLa asistente ve agenda, pacientes y caja, y puede subir historia en papel sin verla; no ve la historia, archivos, firmas ni papeleo.",
  },
  {
    id: "mi_nombre",
    titulo: "Cambiar mi trato y nombre",
    palabras: ["mi nombre", "cambiar mi nombre", "cambiar el nombre", "trato", "mi especialidad"],
    respuesta: "En «Ajustes», en «Mi cuenta», abre «Mi trato y nombre», elige el «Trato», escribe tu nombre y apellido y pulsa «Guardar nombre». El dueño del consultorio cambia ahí también su especialidad. Lo ya firmado o emitido no cambia.",
    asistente: "Tu nombre y trato los cambia el odontólogo o un Admin en «Usuarios».",
    asistencial: "Tu nombre lo escribe un Admin en «Usuarios» antes de tu primer ingreso; después solo se le puede cambiar el trato, porque lo que firmas lleva ese nombre.",
  },
  {
    id: "ajustes_consultorio",
    titulo: "Datos fiscales, horario, lista de precios y logo",
    palabras: ["datos fiscales", "rif", "horario de atencion", "horario", "lista de precios", "tratamientos", "logo", "membrete"],
    respuesta: "Solo el odontólogo, en «Ajustes»: «Datos fiscales» («Guardar datos»), «Horario de atención» («Guardar horario»), «Lista de precios» («Agregar a la lista») y «Logo de tu consultorio» («Subir logo», o «Cambiar o quitar el logo» si ya hay uno; hasta 400 KB).",
  },
  {
    id: "recordar_equipo",
    titulo: "Recordar este equipo",
    palabras: ["recordar equipo", "recordar este equipo", "no pedir clave", "no me pida", "mantener sesion", "no cerrar sesion"],
    respuesta: "Al ingresar puedes marcar «Recordar este equipo por 30 días» para no escribir la contraseña cada vez. Úsalo solo en equipos de confianza.",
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
    palabras: ["instalar", "instalar app", "pantalla de inicio", "celular", "movil", "aplicacion en el telefono"],
    respuesta: "Abre Citadent en el navegador del teléfono y busca en su menú la opción de añadir o instalar en la pantalla de inicio.",
  },
  {
    id: "cerrar_sesion",
    titulo: "Cerrar sesión",
    palabras: ["cerrar sesion", "salir de la cuenta", "desconectar", "salir de la app"],
    respuesta: "Pulsa el botón «Salir» (icono de flecha saliendo). Así la sesión queda cerrada en ese equipo.",
  },
  {
    id: "caja",
    titulo: "Caja y pagos",
    palabras: ["caja", "pago", "pagos", "cobro", "cobre", "abono", "saldo"],
    respuesta: "En «Caja» ves «Recibido hoy», «Por cobrar» y «Cobros del último mes», y entras a «Nuevo cobro» y «Gastos y compras». Toca un cobro para ver su saldo y sus pagos; los de un paciente están en su ficha, en «Ver cobros».",
    asistente: "En «Caja» ves la tasa, quién debe en «Por cobrar» y entras a «Nuevo cobro». Para ver o imprimir los cobros de un paciente, abre su ficha en «Pacientes» y pulsa «Ver cobros». Lo recibido, los totales y los gastos los ve el odontólogo.",
  },
  {
    id: "cobrar",
    titulo: "Registrar un cobro",
    palabras: ["cobrar", "nuevo cobro", "registrar cobro", "hacer un cobro", "registro un cobro"],
    respuesta: "1. En «Caja», pulsa «Nuevo cobro» y busca al paciente.\n2. Agrega los conceptos en USD («+ Otro concepto») y revisa la tasa.\n3. Si paga ya, llena «Pago recibido ahora» o toca «Todo», y pulsa el botón que dice «Guardar cobro pagado», «Guardar con abono» o «Guardar sin pago».\nSi dejas el pago vacío, queda por cobrar.",
  },
  {
    id: "pagos_anular",
    titulo: "Abonar o anular un cobro o un pago",
    palabras: ["anular", "anulo", "anular cobro", "anular pago", "registrar pago", "abonar", "me equivoque en un cobro"],
    respuesta: "1. En «Caja», toca el cobro.\n2. Para abonar usa «Registrar pago» (no puede superar el saldo).\n3. El odontólogo anula con «Anular pago» o «Anular este cobro» y «Confirmar anulación».\nUn cobro con pagos se anula después de anular sus pagos.",
  },
  {
    id: "factura",
    titulo: "Factura y nota de crédito",
    palabras: ["factura", "facturar", "facturas", "nota de credito", "seniat"],
    respuesta: "Citadent no emite facturas.\n1. Abre el cobro y copia sus datos en tu medio autorizado.\n2. Anota el número asignado con «Anotar número».\nSi anulas un cobro ya facturado, haz la nota de crédito en ese medio y anótala en «Nota de crédito».",
  },
  {
    id: "tasa",
    titulo: "Tasa del BCV",
    palabras: ["tasa", "bcv", "dolar", "bolivares", "actualizar ahora", "tasa automatica", "falta la tasa"],
    respuesta: "La tasa del BCV se actualiza sola: Citadent la consulta cada 30 minutos, sin pisar una escrita a mano.\nSi no quieres esperar, en «Caja», en «Tasa BCV», pulsa «Actualizar ahora», que sí reemplaza la de esa fecha valor.\nSi no se puede leer la página del BCV, abre «Escribirla a mano», pon fecha y valor, y pulsa «Guardar tasa».",
  },
  {
    id: "gastos",
    titulo: "Gastos y compras",
    palabras: ["gasto", "gastos", "compra", "compras", "proveedor", "soporte del gasto"],
    respuesta: "1. En «Caja», pulsa «Gastos y compras».\n2. Llena proveedor, fecha y monto (la foto o PDF es opcional) y pulsa «Guardar gasto».\n3. Con «Ver mes» revisas otro mes.\nSolo el odontólogo o un Admin ven y registran los gastos.",
    asistente: "Los gastos y compras los ve y los registra el odontólogo. Si tienes una factura de un proveedor, entrégasela.",
  },
  {
    id: "reportes",
    titulo: "Reportes",
    palabras: ["reporte", "reportes", "cierre del dia", "cierre de caja", "estadisticas", "cuanto entro", "ganancia", "cuanto gane"],
    respuesta: "En el menú, «Reportes» (odontólogo o Admin).\n1. Elige «Hoy», «Ayer», «Esta semana», «Este mes» o «Elegir fechas».\n2. «Cierre del día» muestra la hoja de un día, para imprimir.\n3. «Descargar Excel» o «Descargar PDF».\n«Le quedó» es lo cobrado menos los gastos anotados.",
    asistente: "Los Reportes los ve el odontólogo o un Admin.",
  },
  {
    id: "papeleo",
    titulo: "Papeleo del consultorio",
    palabras: ["papeleo", "obligaciones", "declaracion", "impuestos", "tramites", "documentos del consultorio", "permiso sanitario", "vencimiento"],
    respuesta: "Solo el odontólogo, en «Papeleo».\n1. «Fechas pendientes»: «Agregar fechas propuestas» o «Agregar otra fecha»; al cumplirla, «Ya lo hice».\n2. «Bóveda documental»: «Subir documento» (PDF, foto o CSV; avisa 60 días antes de vencer), «Descargar» o «Borrar».\n3. «Carpeta SENIAT del mes»: resumen en USD y Bs y «Descargar paquete para el contador».",
  },
  {
    id: "relacion",
    titulo: "Relación del mes para el contador",
    palabras: ["contador", "relacion del mes", "relacion", "reporte del mes", "libro de ventas"],
    respuesta: "1. En «Papeleo», pulsa «Relación del mes para el contador».\n2. Elige el mes y pulsa «Ver mes»; revisa lo que diga «Antes de enviar».\n3. Descarga «Paquete para el contador (.zip)», «Solo Excel» o «Imprimir o guardar PDF».",
    alternativa: "en «Papeleo», en la relación del mes, usa otra salida: «Solo Excel» o «Imprimir o guardar PDF».",
  },
  {
    id: "soporte_avanzado",
    titulo: "Soporte avanzado y sus respuestas",
    palabras: ["soporte", "soporte avanzado", "mi solicitud", "respuesta de soporte"],
    respuesta: "Si no lo resolvemos aquí, lo paso a soporte avanzado y te doy el número de la solicitud. No hace falta que esperes en el chat: arriba ves en qué va, y las novedades y la respuesta te las doy aquí, con un aviso en «Soporte 24/7». También puedes preguntarme cómo va tu caso.",
  },
  {
    // Al final: ante un empate gana el tema concreto.
    id: "agenda_vacia",
    titulo: "La agenda no muestra citas o pacientes",
    palabras: ["no carga", "no cargan", "no aparece", "no aparecen", "no sale", "no salen", "no se ve", "no se ven", "no muestra", "no veo", "calendario"],
    respuesta: "Vamos a revisarlo.\n1. En «Agenda», toca el día correcto de la semana (las flechas cambian de semana): solo salen las citas de ese día.\n2. La lista completa está en «Pacientes»; en «Nueva cita» aparecen al escribir nombre, cédula o teléfono y pulsar «Buscar».\n3. Recarga la página.\nSi sigue igual, cuéntame qué ves: ¿la pantalla vacía, un mensaje de error o solo faltan algunas citas?",
  },
];

/** La guía según quién pregunta. */
/** Temas de dinero y de administración: el médico Asistencial no los ve. */
const SOLO_ADMIN = ["caja", "cobrar", "pagos_anular", "factura", "tasa", "gastos", "reportes", "papeleo", "relacion", "usuarios", "ajustes_consultorio", "importar_exportar", "codigo_recuperacion"];
const SIN_ACCESO = "Eso no está en su acceso Asistencial: lo ve y lo hace el odontólogo o un Admin del consultorio.";

export const guiaDe = (rol: Role): Entrada[] =>
  rol === "asistente" ? KB.map((e) => (e.asistente ? { ...e, respuesta: e.asistente } : e))
    : rol === "asistencial" ? KB.map((e) => ({ ...e, respuesta: SOLO_ADMIN.includes(e.id) ? SIN_ACCESO : (e.asistencial ?? e.respuesta), alternativa: SOLO_ADMIN.includes(e.id) ? undefined : e.alternativa }))
    : KB;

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
const NO_SE = "No tengo una respuesta clara para eso.";

/** Busca la guía más parecida a la pregunta: palabra clave = 2 puntos, palabra del título = 1 punto. */
export function buscarRespuesta(pregunta: string, entradas: Entrada[] = KB): { respuesta: string; ids: string[]; confianza: "alta" | "baja" } {
  const q = ` ${normalizar(pregunta)} `;
  const puntuadas = entradas.map((e) => {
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
