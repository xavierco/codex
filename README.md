# Consultorio odontológico (Venezuela)

Agenda, pacientes, historia clínica con odontograma, archivos y consentimiento firmado. Cobros en USD y Bs, gastos, relación mensual para el contador y avisos de vencimientos. Recordatorios por WhatsApp y vista «Tu mañana». Invitación a control.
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
- Los datos quedan en `data/pg`. No ejecute dos copias de la app sobre la misma carpeta.
- Con `DATABASE_URL` se usa un servidor PostgreSQL en vez de `data/pg`.

## Cobros y papeleo

- **Caja → Tasa BCV:** «Traer del BCV» la lee de bcv.org.ve cuando usted lo pide; si no hay internet o la página cambia, se escribe a mano. Cada cobro y pago guarda la tasa del día y los Bs de ese momento.
- **La app no emite facturas.** En cada cobro copie los datos al portal del SENIAT o a su medio autorizado y anote el número y control que le asigne.
- Cobros, pagos y gastos no se editan ni se borran: se anulan con un motivo (solo el odontólogo).
- **Caja → Gastos y compras:** guarde cada compra con foto o PDF del soporte.
- **Papeleo → Relación del mes:** el paquete .zip trae el Excel (ventas, compras y detalle) y los soportes. Para PDF use «Imprimir o guardar PDF».
- **Papeleo:** fechas por cumplir y documentos con vencimiento. Las fechas propuestas salen de `docs/01-obligaciones-venezuela.md`; confírmelas con su contador.
- La asistente puede cobrar y anotar gastos; no ve Papeleo ni las relaciones, y no puede anular.

## Recordatorios y «Tu mañana»

- **La app no envía nada sola.** Prepara el mensaje y abre WhatsApp; usted pulsa enviar allí. Úsela en el teléfono (o WhatsApp Web) del consultorio.
- Solo se ofrece WhatsApp si el paciente aceptó (casilla en su ficha, o el botón «Aceptó WhatsApp»). Los mensajes no llevan el motivo de la cita.
- Recordatorios: un día antes (no si la cita se creó con menos de 24 h) y 2 horas antes. La agenda avisa cuántos hay por enviar mientras esté abierta; no llegan notificaciones con la app cerrada.
- «Abierto en WhatsApp» significa que se abrió el mensaje, no que se haya entregado.
- **Tu mañana** (botón en la agenda): el próximo día con citas, quién falta por confirmar, quién no llegó y quién quedó sin nueva cita.
- **Reprogramar** propone huecos libres según **Ajustes → Horario de atención**, sin feriados nacionales.

## Seguimiento

Botón **Seguimiento** en la agenda.

- **Sin control reciente:** quién lleva 6, 12 o 24 meses sin venir y sin cita. La invitación solo se ofrece a quien aceptó WhatsApp y no se repite en 90 días. «No escribirle más» lo saca de la lista.
- La conexión automática con WhatsApp Business y la recepción con IA quedan para después de un piloto: necesitan cuentas de pago y un servidor público.
- El registro de llamadas perdidas está construido pero apagado (`MISSED_CALLS` en `src/lib/features.ts`).

## Respaldo

En la app: **Ajustes → Respaldo**. Elija una carpeta (lo mejor: disco externo, o una carpeta de OneDrive o Google Drive) y una contraseña.

- Se hace solo mientras la app esté encendida: cada 2 horas si hubo cambios, y al menos una vez al día. Se guarda una copia por día durante 30 días.
- La copia incluye todo (pacientes, historias, radiografías, firmas y usuarios) y va cifrada.
- **Anote la contraseña fuera de la computadora.** Sin ella no hay forma de abrir el respaldo.

### Recuperar los datos

Con la app apagada. Si existe `data/pg`, cámbiele el nombre antes (no la borre): la restauración nunca escribe encima.

```powershell
node scripts/restore.mjs "E:\Respaldos\respaldo-AAAA-MM-DD_HH-MM-SS.odb"
```

Para solo comprobar que una copia sirve, sin escribir nada, agregue `--revisar` al final. Conviene hacerlo una vez al mes.

## Contraseñas

- Cada usuario cambia la suya en **Ajustes → Mi cuenta**.
- El odontólogo debe generar ahí su **código de recuperación** y anotarlo fuera de la computadora. Sirve una vez, desde «Olvidé mi contraseña».
- Si la asistente olvida la suya, el odontólogo le pone una nueva en **Ajustes → Usuarios**.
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
