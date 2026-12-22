# Plan desde cero

**Fecha:** 22 de diciembre de 2026. Reemplaza el plan de sprints de la especificación v1.0, que partía de un código que no tenemos.
Base legal: [01-obligaciones-venezuela.md](01-obligaciones-venezuela.md).

## Para quién y para qué

Odontólogo venezolano en libre ejercicio, con poco personal. La app le quita trabajo administrativo en tres frentes:

1. **Historia clínica** rápida de llenar y fácil de consultar.
2. **Pacientes y agenda** sin llamadas ni cuadernos.
3. **Papeleo al día:** cobros, soportes para el contador y vencimientos.

## Decisiones de partida

- App web instalable en el teléfono (PWA), Next.js + TypeScript + PostgreSQL (PGlite en desarrollo).
- Solo Venezuela. Sin la versión de Colombia.
- **La app no emite facturas.** Prepara los datos para el portal del SENIAT o el medio autorizado que use el odontólogo, y guarda el número que ese medio asigne.
- IGTF apagado; se activa solo si el consultorio es contribuyente especial.
- Funciona sin IA. La IA se agrega al final.

## Fases

### Fase 1: uso diario
- Ingreso, consultorio y usuarios (odontólogo, asistente).
- Pacientes: ficha corta con cédula, teléfono y antecedentes marcando casillas.
- Historia clínica: motivo, odontograma tocando el diente, plantillas de procedimientos frecuentes, fotos y radiografías, consentimiento firmado en pantalla, adendas sin sobrescribir.
- Agenda con estados de cita.

**Listo cuando:** un odontólogo registra un paciente nuevo, su evolución y la próxima cita desde el teléfono.

### Fase 2: dinero y papeleo (ideal antes del 19-04-2027)
- Cobros en USD y Bs con la tasa BCV guardada en cada operación.
- Datos de factura listos para copiar al medio autorizado; registro de número y control.
- Gastos y compras con foto del soporte.
- Relación mensual de ventas y compras en Excel y PDF.
- Calendario de obligaciones con avisos y carpeta de documentos con vencimientos.

**Listo cuando:** el contador recibe el mes completo sin pedir nada más.

### Fase 3: menos ausencias
- Recordatorios 24 h y 2 h antes, con envío asistido desde el WhatsApp del consultorio.
- Reprogramación y vista "Tu mañana".

### Fase 4: automatización
- WhatsApp Business API, recepción con IA, llamadas perdidas, reactivación.
- Reseñas y captación por anuncios **solo después** de que un abogado o el Colegio confirmen que se permiten.

## Los 7 flujos del reel frente a la norma venezolana

| Flujo | Situación |
|---|---|
| Recepción, llamadas perdidas, recordatorios, Tu mañana | Viables; pedir consentimiento para escribir |
| Pacientes dormidos | Viable como recordatorio de control; confirmar |
| Pacientes nuevos desde anuncios | **Riesgo:** la publicidad está muy restringida |
| Reseñas | **Riesgo:** puede considerarse promoción personal |
| Dar precios por chat | Responder en privado al que pregunta; no publicarlos. Confirmar |

## Reglas de diseño (errores de la especificación que no se repiten)

1. Guardar los Bs realmente cobrados; no recalcularlos desde USD redondeados.
2. Anular con un registro nuevo, sin tocar el original ni su hash.
3. El paciente se crea (provisional) al agendar.
4. El choque de citas se valida por rango horario completo.
5. Tasas manuales separadas por consultorio.
6. Respaldar la base completa, incluidas las claves de documentos.
7. Enviar respuestas inmediatas al momento; la cola es para programados y reintentos.
8. Alertas sin duplicados por documento, vencimiento y umbral.

## Pendiente de confirmar con personas

- Un odontólogo que haga de piloto: cómo llena hoy la historia y qué papeleo le quita más tiempo.
- Un contador en Venezuela: las preguntas del documento 01.
