# Consultorio odontológico (Venezuela)

Agenda, pacientes, historia clínica con odontograma, archivos y consentimiento firmado. Historia en papel: se fotografían las hojas (o se elige un PDF) y quedan como un documento en la ficha, sin IA ni servicios externos. Importar y exportar pacientes está en Ajustes. Cobros en USD y Bs, gastos, relación mensual para el contador y avisos de vencimientos. Recordatorios por WhatsApp y vista «Tu mañana». Invitación a control.
Plan y obligaciones legales investigadas: carpeta `docs/`.

## Probar con datos ficticios

```powershell
npm install
```

```powershell
npm run demo
```

Abra http://localhost:3000. El usuario de prueba está en `src/lib/demo.ts`. Usa la base `data/demo` y solo responde en esta computadora.

## Usar en el consultorio

```powershell
npm run build
```

```powershell
npm start
```

- La primera vez aparece la pantalla para crear el consultorio. **Créelo antes de dejar que otros entren a la red.**
- Desde el teléfono, en la misma WiFi: `http://IP-DE-LA-COMPUTADORA:3000`. Windows puede pedir permiso en el firewall.
- En la red local la conexión va sin cifrar (HTTP). No la publique en internet así.
- Ingreso con huella o Face ID: **apagado**. Solo se enciende con `PASSKEYS=on` y `APP_ORIGIN=https://su-dominio` (`APP_ORIGIN` sin `PASSKEYS` solo sirve para el botón de los correos).
- Los datos quedan en `data/pg`. No ejecute dos copias de la app sobre la misma carpeta.
- Con `DATABASE_URL` se usa un servidor PostgreSQL en vez de `data/pg`.

## Periodontograma (en prueba)

Pestaña junto al odontograma, con sus mismos permisos. 6 sitios por diente: sondaje, margen, sangrado, supuración, placa, movilidad y furcas. Ausentes e implantes se precargan del odontograma, sin modificarlo.

- El borrador se guarda solo, por cambios sueltos: aguanta cortes de conexión (lo pendiente queda en el equipo hasta 24 h) y dos pestañas. «Cerrar y firmar» lo congela (la base no deja modificarlo); las correcciones van como notas.
- El margen se guarda siempre con + = recesión. El signo que se ve, el orden de sondaje y si el sangrado se marca antes o después son preferencias del consultorio y no cambian los datos.
- Un margen sin anotar no es 0: el nivel de inserción de ese sitio sale como estimado (`*`).
- Sin diagnóstico automático y nada va a la IA. El aviso «En prueba» se quita cuando un odontólogo lo apruebe (`src/components/PerioEditor.tsx` y la página de la lista).

## Cobros y papeleo

- **Caja → Tasa BCV:** se actualiza sola desde bcv.org.ve (al arrancar y cada 30 minutos), sin pisar una escrita a mano; «Actualizar ahora» la consulta en el momento y si no hay internet o la página cambia, se escribe a mano. Cada cobro y pago guarda la tasa del día y los Bs de ese momento.
- **La app no emite facturas.** En cada cobro copie los datos al portal del SENIAT o a su medio autorizado y anote el número y control que le asigne.
- Cobros, pagos y gastos no se editan ni se borran: se anulan con un motivo (solo el odontólogo o un Admin).
- **Ficha → Presupuestos:** plan de tratamiento con etapas opcionales (pendiente, aceptada, en curso, completada, cancelada), subtotales en USD y Bs a la tasa del día. No es factura.
- **Cobro → Dividir en varias formas de pago:** un abono repartido entre USD y Bs; cada tramo guarda su medio, tasa y referencia.
- **Caja → Arqueo de caja:** cobrado por medio y moneda, contado contra esperado e historial de cierres (dueño y Admin).
- **Caja → Gastos y compras:** guarde cada compra con foto o PDF del soporte.
- **Papeleo → Relación del mes:** el paquete .zip trae el Excel (ventas, compras y detalle) y los soportes. Para PDF use «Imprimir o guardar PDF».
- **Papeleo:** fechas por cumplir y documentos con vencimiento. Las fechas propuestas salen de `docs/01-obligaciones-venezuela.md`; confírmelas con su contador.
- La asistente cobra, registra pagos, la tasa y el número de factura, y ve quién debe (y los cobros de un paciente en su ficha, «Ver cobros»). No ve lo recibido hoy, la deuda total, los cobros del mes, los gastos, Papeleo ni las relaciones, y no puede anular.

## Usuarios y roles

Cada persona entra con su propio usuario. El dueño o un Admin los agregan en **Usuarios**.

| Usuario | Qué ve |
|---|---|
| Odontólogo (el dueño) | Todo. |
| Admin (médico) | Lo mismo que el dueño: ingresos, Caja, gastos, Reportes, Papeleo, usuarios y ajustes. |
| Asistencial (médico) | Solo lo clínico: agenda, pacientes, historia, odontograma, periodontograma, archivos, consentimientos y remisiones. No ve montos. |
| Asistente | Agenda, pacientes y Caja (con los límites de «Cobros y papeleo»). No ve la historia clínica, archivos, firmas, Reportes ni Papeleo. Puede subir historia en papel, sin verla después. |

La clave temporal que llega por correo al invitar vence en 48 horas; la de **Usuarios → Dar contraseña temporal**, en 24. Con cualquiera de las dos, al entrar se crea una contraseña propia.

## Varios médicos

Los médicos (nombre, especialidad, rol, activo o inactivo) se llevan en **Usuarios**. Uno que todavía no tenga usuario lo recibe con **Darle usuario**.

- Con dos o más médicos activos, la cita pide «Médico», y la evolución, el cobro y el periodontograma «Atendido por». La agenda filtra y colorea por médico, y el choque de horario se mira por médico. Con uno solo no aparece nada de esto.
- Lo escrito queda firmado y auditado por el usuario que lo escribe; el médico elegido es solo «Atendido por».
- Desactivar un médico no borra ni cambia lo anterior. Lo anterior a la lista queda a nombre del dueño.
- Remisiones: desde la ficha, «Remitir a otro médico»; se agendan desde ahí y quedan pendientes, agendadas o atendidas (`/remisiones`).
- Quién puede usar cada pantalla, acción y API está en `src/lib/permisos.ts`; `tests/permisos.test.ts` falla si algo nuevo no figura.

## Recordatorios y «Tu mañana»

- **En el modo asistido (el de siempre) la app no envía nada sola.** Prepara el mensaje y abre WhatsApp; usted pulsa enviar allí. Úsela en el teléfono (o WhatsApp Web) del consultorio.
- Solo se ofrece WhatsApp si el paciente aceptó (casilla en su ficha, o el botón «Aceptó WhatsApp»). Los mensajes no llevan el motivo de la cita.
- Recordatorios: un día antes (no si la cita se creó con menos de 24 h) y 2 horas antes. La agenda avisa cuántos hay por enviar mientras esté abierta; no llegan notificaciones con la app cerrada.
- «Abierto en WhatsApp» significa que se abrió el mensaje, no que se haya entregado.
- **Tu mañana** (botón en la agenda): el próximo día con citas, quién falta por confirmar, quién no llegó y quién quedó sin nueva cita.
- **Reprogramar** propone huecos libres según **Ajustes → Horario de atención**, sin feriados nacionales.

## WhatsApp: asistido, simulado y real

- **Asistido** (así viene): la app escribe el mensaje y abre WhatsApp; usted pulsa enviar. No necesita cuentas ni configuración.
- **Simulado** (`WHATSAPP_ENABLED=true` con `WHATSAPP_MODE=dryrun`, el valor por defecto): los recordatorios automáticos se programan y registran como si salieran, pero **no se envía nada a Meta**. Sirve para probar, junto con `scripts/wa-sim.mjs`, que imita las respuestas.
- **Real** (`WHATSAPP_ENABLED=true` y `WHATSAPP_MODE=live`): envía de verdad y recibe respuestas. Necesita cuenta de Meta, plantillas aprobadas, un webhook público y la tarea periódica que despacha la cola. Apagado por defecto.

Las variables y el paso a real están en [docs/whatsapp.md](docs/whatsapp.md).

## Seguimiento

Botón **Seguimiento** en la agenda.

- **Sin control reciente:** quién lleva 6, 12 o 24 meses sin venir y sin cita. La invitación solo se ofrece a quien aceptó WhatsApp y no se repite en 90 días. «No escribirle más» lo saca de la lista.
- La conexión automática con WhatsApp Business (modo real) está hecha y viene apagada: necesita una cuenta de pago y un servidor público. La recepción con IA queda para después de un piloto.
- El registro de llamadas perdidas está construido pero apagado (`MISSED_CALLS` en `src/lib/features.ts`).

## Ayuda sin sesión (ingreso)

Botón «Soporte 24/7» en `/ingresar` e `/inicio`. **Apagado** salvo `SUPPORT_PUBLIC_ENABLED=true`.

- 3 consultas por visitante en 24 horas (cookie y hash de la IP). La IA usa `SUPPORT_AI_ENABLED` y `ANTHROPIC_API_KEY`; sin ellas, o con el tope de IA agotado, responde la guía local.
- `SUPPORT_PUBLIC_AI_DAILY_LIMIT`: tope de llamadas a la IA en 24 horas entre todos los visitantes (30).
- Detrás de un proxy (Caddy) ponga `SUPPORT_PUBLIC_TRUST_PROXY=true`; sin eso todos comparten un mismo cupo. Sin proxy no la ponga: permitiría falsear la IP.

## Soporte con sesión

La asistente de Citadent (IA) contesta con la guía de la app y, si no lo resuelve, registra ella misma una solicitud para soporte avanzado: cuando no sabe, cuando el usuario dice que sigue igual o cuando pide atención. Antes pregunta lo que falte (de a una, máximo 3). Sin IA funciona igual con textos fijos y la oferta de «sí». No recibe imágenes.

- El número visible es AAAAMMDD-N (día de Caracas, un solo contador para la instalación); el id interno no cambia.
- A la solicitud se le añade sola la pantalla, la versión, el navegador, la hora y el código de la última pantalla que falló.
- Soporte contesta por la misma solicitud con `soporte-tickets` (tomar, avance, pedir, responder, cerrar), que habla con la app por un socket local del contenedor. El texto se muestra tal cual. La vista previa enseña lo que escribió el cliente y una marca; `--confirmar <marca>` no envía si luego cambió algo. A soporte se le avisa cuando el cliente lleva 20 segundos sin escribir.
- El cliente ve en el chat en qué va (recibida, en revisión, causa encontrada, probando, lista, resuelta) y la hora del último cambio; lo marca soporte, nunca la IA.
- Al contestar una pregunta de soporte, la IA solo clasifica (contestó, no sabe, se culpa, agradece, resuelto, a medias) y el código pone una frase fija. Si queda algo sin contestar, hay una sola repregunta. Solo un «sí» claro cierra.
- Si el texto de la IA dice que pasó, registró o avisó sin haberlo hecho, el servidor registra la solicitud o cambia la frase.
- Avisos fuera de la app, sin el texto del caso: novedades a los 2 minutos si no se leyeron; «falta un dato», como mucho 3 (2 o 15 minutos, 1 hora y al día siguiente, los dos últimos de 8:00 a 20:00 del país del teléfono) y la solicitud queda en pausa. Solo al correo confirmado, dentro del tope diario y dejando 30 envíos para recuperar contraseñas. Un envío fallido se reintenta una vez con la misma clave; si Meta no contesta, se esperan 10 minutos antes del correo.
- WhatsApp está apagado. Para encenderlo: plantillas `soporte_respuesta` y `soporte_falta_info` aprobadas por Meta (textos en `src/lib/support/avisos.ts`), `SUPPORT_WHATSAPP_ENABLED=true` con WhatsApp en modo `live`, y el consentimiento de cada usuario. Con la bandera encendida, quien contesta a un aviso recibe una vez «Este número solo envía avisos» y no queda pendiente de recepción; si su número también es de un paciente, solo se toma así lo que cita el aviso o lo escrito cuando no hay un recordatorio de cita en 48 h.
- Estados: abierto, espera_cliente, respondido (`en_curso`) y cerrado (`resuelto`).

## Autodiagnóstico y registro de fallas

- Al abrir el chat de soporte se revisa la instalación sin IA ni gasto: servidor y base, guardado, tasa BCV, correo, copia de seguridad, versión de la pantalla y fallas recientes de esa persona. Si algo falla abre **una** solicitud (máximo 5 automáticas al día por consultorio). «Revisar de nuevo» repite la revisión.
- La tabla `fallas` guarda tipo, pantalla (sin ids ni parámetros), código, versión y veces; nunca el mensaje del error ni datos escritos. Se borra a los 90 días y no entra en la copia de seguridad.
- Fallas conocidas: `src/lib/support/conocidas.ts`. Al publicar una corrección, sube `version` en `package.json` y anota `desde`.
- «¿Algún problema recientemente?», «¿está caído?» o «¿funciona bien?» se contestan con la revisión de ese momento y las fallas de los últimos 7 días que esa persona puede conocer, sin IA ni gastar consulta. La IA tiene la instrucción de no afirmar ni negar fallas, y el código quita esas frases si las escribe.
- Estado en JSON, solo lectura y sin puertos: `docker exec <contenedor> node scripts/estado.mjs`.

## Recuperar la cuenta por correo (Resend)

- Al crear el consultorio son obligatorios el móvil del titular (+58 o +57) y el correo; si el envío falla o el correo está apagado, la cuenta se crea igual.
- A quien le falta correo confirmado o teléfono se le recuerda en la pantalla de entrada («Ahora no» lo calla hasta otro ingreso o un día); a las asistentes se les recomienda, no se les exige.
- Añadir el primer correo y añadir o cambiar el teléfono no piden contraseña. Cambiar un correo confirmado pide la contraseña o un código al correo anterior, y a este se le avisa.
- El móvil es de la cuenta (no el del consultorio). El consentimiento para avisos por WhatsApp es opcional, guarda fecha y texto, y se quita en Ajustes → Mi cuenta.
- Tras ingresar, el equipo guarda 90 días una cookie firmada con el identificador de la cuenta (no el correo). Con ella, `/recuperar` y el chat público muestran el correo enmascarado; salir la conserva y «No es mi cuenta» la borra.
- En Soporte con sesión, las preguntas sobre el correo de recuperación se contestan con código, sin IA, y solo sobre la cuenta propia.

**Apagado** salvo `RESET_EMAIL_ENABLED=true` y `RESEND_API_KEY`. Cada usuario confirma su correo en **Ajustes → Mi cuenta**.

- Código de 8 caracteres, 15 minutos, 5 intentos, un solo uso. Topes por correo (5), IP (15 pedidos, 20 intentos) y envíos totales (`RESET_EMAIL_DAILY_LIMIT`, 80) en 24 horas.
- Todos los correos salen de una sola plantilla (`src/lib/correo-plantilla.ts`): HTML con su versión en texto y el logo incrustado. El botón de los avisos de soporte apunta a `APP_ORIGIN` y abre el chat; sin esa variable no hay botón. Los correos con código no llevan enlaces.
- Modo de prueba (no envía): `RESET_EMAIL_OUTBOX=/ruta/archivo`. Solo en pruebas o demo en memoria; con `DATABASE_URL` se ignora.
- Detrás de un proxy use `SUPPORT_PUBLIC_TRUST_PROXY=true` (ver arriba): vale también aquí.

## Respaldo

Las copias de seguridad se hacen en el servidor, fuera de la app. La app ya no ofrece respaldo propio ni hace copias sola.

### Recuperar un respaldo antiguo de la app (`.odb`)

Con la app apagada. Si existe `data/pg`, cámbiele el nombre antes (no la borre): la restauración nunca escribe encima.

```powershell
node scripts/restore.mjs "E:\Respaldos\respaldo-AAAA-MM-DD_HH-MM-SS.odb"
```

Para solo comprobar que una copia sirve, sin escribir nada, agregue `--revisar` al final.

## Contraseñas

- Cada usuario cambia la suya en **Ajustes → Mi cuenta**.
- El odontólogo debe generar ahí su **código de recuperación** y anotarlo fuera de la computadora. Sirve una vez, desde «Olvidé mi contraseña».
- Si alguien no puede entrar, el odontólogo o un Admin le da una en **Usuarios → Dar contraseña temporal**.
- Al restaurar un respaldo vuelven las contraseñas que había cuando se hizo la copia.

Si se perdieron la contraseña y el código, en la computadora del consultorio y con la app apagada:

```powershell
node scripts/reset-password.mjs nombre-de-usuario
```

## Pruebas

```powershell
npm test
```

```powershell
npm run typecheck
```

## Versión

El archivo `VERSION` (AAAAMMDD-N) es la fuente única de la versión publicada; se muestra al pie de Ajustes (con «· Demo» si `DEMO_MODE=1`). Cada publicación lleva el tag `vAAAAMMDD-N`.
