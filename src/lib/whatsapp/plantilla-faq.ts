// Plantilla inicial (editable) para la ficha del Asistente IA. Sin precios ni datos inventados: se completan a mano.
export const PLANTILLA_FAQ = `HORARIOS DE ATENCIÓN
Lunes a viernes: 8:00 a. m. – 12:00 m. y 2:00 – 6:00 p. m. (ajuste a su horario)
Sábados: 8:00 a. m. – 12:00 m. · Domingos y feriados: cerrado

SERVICIOS
Consulta y diagnóstico, limpieza (profilaxis), resinas (calzas), extracciones, endodoncia (tratamiento de conducto), ortodoncia, prótesis, blanqueamiento y odontopediatría.
Precios: se informan en la consulta (o anote aquí los que quiera compartir).

FORMAS DE PAGO
- USD en efectivo
- Zelle
- Pago Móvil o transferencia en bolívares, a la tasa oficial BCV del día
- Punto de venta (tarjeta de débito o crédito)

CONFIRMACIÓN Y REPROGRAMACIÓN
Enviamos un recordatorio antes de la cita: por favor confírmela.
Si no puede asistir, avísenos con al menos 24 horas para reprogramarla.
Llegue 10 minutos antes.

DIRECCIÓN Y CONTACTO
(Escriba aquí la dirección, punto de referencia y teléfono)`;

/** La plantilla nunca borra lo escrito: se agrega al final. Null = no cabe. */
export function anexarPlantilla(actual: string, max: number): string | null {
  const texto = actual.trim() ? `${actual.trimEnd()}\n\n${PLANTILLA_FAQ}` : PLANTILLA_FAQ;
  return texto.length <= max ? texto : null;
}
