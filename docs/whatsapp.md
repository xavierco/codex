# WhatsApp (Cloud API)

Recordatorios de cita por WhatsApp con botones de respuesta. Por defecto está apagado y en modo simulación.

## Variables de entorno

| Variable | Descripción |
|---|---|
| `WHATSAPP_ENABLED` | `true` para activar el envío. Cualquier otro valor lo deja apagado. |
| `WHATSAPP_MODE` | `dryrun` (solo registra, no llama a Meta) o `live` (envía de verdad). Por defecto `dryrun`. |
| `WHATSAPP_TOKEN` | Token de acceso de la app de Meta. Secreto. |
| `WHATSAPP_PHONE_ID` | ID del número de teléfono de WhatsApp Business. |
| `WHATSAPP_GRAPH_VERSION` | Versión de la Graph API (por defecto `v21.0`). |
| `WHATSAPP_TEMPLATE_BUTTONS` | `true` para mandar los botones con las plantillas. Apagado por defecto: activarlo solo cuando Meta haya aprobado las plantillas **con** esos botones, en este orden (Meta rechaza componentes que la plantilla no tiene). |
| `WHATSAPP_APP_SECRET` | Secreto de la app de Meta; valida la firma `X-Hub-Signature-256` del webhook. Secreto. |
| `WHATSAPP_VERIFY_TOKEN` | Token de verificación del webhook (paso `hub.verify_token`). Secreto. |
| `WHATSAPP_CRON_SECRET` | Secreto del tick periódico (`Authorization: Bearer ...`). Secreto. |
| `WHATSAPP_TEST_ALLOWLIST` | Lista de teléfonos permitidos durante las pruebas (separados por comas). Definida, aunque esté vacía, solo se envía a ellos: vacía = a nadie. Se comprueba al encolar y otra vez al enviar. |
| `WHATSAPP_TEMPLATE_LANG` | Idioma de las plantillas de recordatorio (por defecto `es`). Debe coincidir con el aprobado en Meta. El `compose.yml` de producción no la pasa: allí es siempre `es`. |
| `SUPPORT_WHATSAPP_ENABLED` | `true` para avisar de las solicitudes de soporte por WhatsApp (plantillas `soporte_respuesta` y `soporte_falta_info`). Apagada por defecto. |
| `WHATSAPP_WABA_ID` | ID de la cuenta de WhatsApp Business. La app no la usa: solo el guion del piloto, para consultar las plantillas (si falta, intenta sacarlo del token). |

Los secretos no van en el repositorio: se configuran en el entorno de la app.

## Cómo apagar todo

1. Poner `WHATSAPP_ENABLED=false` en el entorno de la app.
2. Reiniciar la app.
3. Opcional: quitar la línea de cron (ver abajo), para que el tick deje de llamar.

## Tick cada 5 minutos (cron del host)

En producción la app **no** escucha en `127.0.0.1`: la dirección es la que responda `docker compose port app 3000` en `/opt/odonto` (la IP privada de Tailscale). El secreto va en un archivo que solo lee root (modo 600), nunca en la línea de comandos, porque se vería con `ps`:

```
# /opt/odonto/whatsapp-cron.conf  (root, 600)
url = "http://<dirección:puerto>/api/internal/whatsapp/tick"
header = "Authorization: Bearer <WHATSAPP_CRON_SECRET>"

# /etc/cron.d/odonto-whatsapp
*/5 * * * * root curl -fsS -X POST -K /opt/odonto/whatsapp-cron.conf >/dev/null 2>&1
```

El guion `encender-piloto.sh` del piloto instala esto y además guarda los contadores en un registro.

## Plantillas (para aprobar en Meta)

Categoría `utility`. Textos tal cual están en `src/lib/whatsapp/templates.ts` (`TEMPLATE_TEXTS`).

**Idioma:** el código de idioma enviado a Meta sale de la variable de entorno `WHATSAPP_TEMPLATE_LANG` (por defecto `es`; por ejemplo `es_CO`). Se lee al construir cada payload, así que cambiarla no requiere tocar código. Debe coincidir con el idioma con el que se aprobó la plantilla en Meta.

**cita_recordatorio_24h** (`r24`)

> Hola {{1}}, te recordamos tu cita en {{2}} el {{3}} a las {{4}}, ¿nos confirmas tu asistencia?

Botones: `Sí, asistiré`, `No podré ir`, `Dejar de recibir`

**cita_recordatorio_2h** (`r2`)

> Hola {{1}}, tu cita en {{2}} es hoy a las {{3}}, y si ya vas en camino, avísanos con el botón.

Botones: `Estoy en camino`, `No podré ir`

**cita_cancelada** (`cancel`)

> Hola {{1}}, tu cita en {{2}} del {{3}} a las {{4}} fue cancelada. Escríbenos o contacta al consultorio para una nueva fecha.

Sin botones.

## Qué hace cada botón (sin IA)

El identificador del botón es el UUID del envío. Se verifica contra el teléfono remitente, la clínica y la hora de la cita recordada.

- **Sí, asistiré:** la cita pasa a «Confirmada».
- **Estoy en camino:** la cita queda marcada «En camino».
- **No podré ir:** la cita pasa a «Cancelada» (se libera la hora), recepción la ve en el WhatsApp del consultorio y se le ofrecen horas libres. Si elige una que siga libre (hasta 24 h después), se agenda; si no responde, queda cancelada.
- **Dejar de recibir:** baja.

Con `WHATSAPP_TEMPLATE_BUTTONS` apagado, Meta devuelve solo el texto del botón: confirmar, en camino y la baja siguen funcionando, pero «No podré ir» no cancela; la atiende recepción desde el WhatsApp del consultorio.

Las citas pasadas, canceladas o ya movidas no cambian. El texto libre no cancela ni reprograma. Las respuestas al paciente solo salen con `WHATSAPP_ENABLED=true` (y respetan `WHATSAPP_TEST_ALLOWLIST`).

## Probar en local

Ver `scripts/wa-sim.mjs` (cabecera con ejemplos). Usa secretos de prueba, nunca llama a Meta.

## Reversa completa

1. `WHATSAPP_ENABLED=false` y reiniciar la app.
2. Quitar la línea de cron del host.
3. Desuscribir el webhook en el panel de Meta.
4. Eliminar las tablas (destruye el historial):
   `DROP TABLE wa_inbound, wa_outbound, wa_optout;`
