# wa-worker — Puente WhatsApp Web (Baileys) multi-consultorio · Fases 1 y 2

Proceso Node aparte de Citadent (no entra en el bundle de Next.js). **0 % IA**: solo reglas deterministas.
Una sesión de WhatsApp (un QR, un número) por consultorio (`clinic_id`), aisladas entre sí.
Alcance: Venezuela (`America/Caracas`, UTC-4 fijo).

## Qué hace
- Gestiona una sesión Baileys por `clinic_id` en `sessions/<clinic_id>/` (carpeta 700, fuera de git). Reconexión con backoff; si un consultorio cae, los demás siguen.
- API interna `127.0.0.1` con token: estado, QR (data URL PNG), conectar, volver a generar QR, desconectar, encender/apagar automatización, dry-run.
- Despacha la cola `wa_outbound` con `transport='baileys'` (recordatorios r24/r2/cancel) **en modo dry-run por defecto**: registra el envío simulado en `wa_dispatch_log` y no transmite nada.
- Controles anti-bloqueo por consultorio: pausa aleatoria 8–20 s entre envíos, tope por hora y por día, ventana horaria (por defecto 08:00–20:00 Caracas), consentimiento (`whatsapp_opt_in = true`) y BAJA (`wa_optout`) revalidados justo antes de enviar. Texto sin datos clínicos (nombre de pila, consultorio, fecha/hora).
- Parser de respuestas (`src/parser.ts`): SI/CONFIRMAR, NO/CANCELAR, REPROGRAMAR, BAJA, ALTA y menú 1/2/3/0.
- **Fase 2 (confirmaciones):** con la automatización encendida, un SI claro a un recordatorio de las últimas 72 h confirma la cita. Lo ambiguo y un teléfono con citas en pie de dos pacientes los atiende recepción desde el WhatsApp del consultorio. BAJA manda siempre.
- **Fase 3 (reprogramación, migración 032):** «2» o «reprogramar» ofrece hasta 4 horarios libres (horario de `clinics.hours`; si no hay, L–V 8–12 y 2–6, sábado 8–12; sin feriados). El paciente elige 1–4, pide otro día o responde 0 para mantener. La oferta dura 2 h desde que sale.
- **Cancelación en dos pasos:** Nada cancela de golpe: CANCELAR, «cancelar mi cita» o cualquier «no» encolan la pregunta (`ask_cancel`, vale 24 h). Un «no» suelto pregunta una sola vez por cita y horario; CANCELAR la repite si ya venció o se resolvió. Cuando la pregunta es lo último enviado: «1» o CANCELAR cancela, «2» / «no» / «mantener» conserva la cita (y lo confirma) y «3» / «reprogramar» ofrece horarios sin cancelar; «sí»/«ok» suelto no hace nada. Si no, 1/2/3 conservan el significado del recordatorio. CANCELAR solo ejecuta si la pregunta de esa cita ya salió. Si hay una pregunta abierta por otra cita, CANCELAR va a revisión.
- **Chat de recepción:** un `fromMe` cuyo id no lleva la marca del worker (`src/message-id.ts`) se anota como `manual_chat` (sin texto); desde entonces solo actúan BAJA, CANCELAR (que pregunta) y confirmaciones inequívocas. Las respuestas automáticas de WhatsApp Business también cuentan como manuales.
- Acuses y pregunta (migraciones 029 y 030) salen por la misma cola que los recordatorios: ventana horaria, topes, pausas, BAJA, consentimiento y modo prueba.
- Cortesía (migración 031): un «gracias» o despedida recibe «¡Con mucho gusto…!» una sola vez, solo si el bot escribió en las últimas 24 h; después calla y no va a revisión.
- **Fase 5.1 (pedidos espontáneos, migración 034):** sin recordatorio abierto, «quiero reprogramar/cancelar mi cita», «¿cuándo es mi cita?» o «confirmo mi cita» atienden la próxima cita futura del teléfono (`src/gestion.ts`, `src/gestion-flow.ts`). Cancelar siempre pregunta primero. Sin citas, no registrado o varios pacientes con citas: aviso cordial (`gestion_info`). Si hay un recordatorio vigente, 1/2/3 y reprogramar siguen igual; cancelar, con o sin recordatorio, siempre es en dos pasos.
- **Modo prueba:** no se transmite nada y **ninguna respuesta cambia citas**; se anota como `sim_*`.

## Arranque
```bash
cd wa-worker
npm install
# 1) Aplicar las migraciones 028, 029, 030 y 031 en la base de Citadent (PostgreSQL) arrancando la app una vez.
# 2) Definir las variables (ver abajo) y:
npm start
```
Requiere PostgreSQL (`DATABASE_URL`): el worker se conecta a la misma base que Citadent. Con PGlite embebido no hay conexión de red; úsese solo para pruebas.

## Comportamiento ante fallos
- Corre **un solo** worker por base (candado en PostgreSQL).
- Reconexión con espera creciente, hasta 30 intentos (~2 h); luego hay que tocar «Reintentar conexión». Si el número es rechazado (403) o la sesión es reemplazada (440), no insiste.
- Un envío que quedó a medias (`envio_incierto`) **no se reenvía**: mejor perder un recordatorio que duplicarlo.
- Del chat solo se anotan las BAJA y las respuestas a recordatorios enviados en las últimas 72 h.
- Aviso de cancelación: usa la misma cola (`kind='cancel'`, `transport='baileys'`).

## Variables de entorno (sin valores secretos aquí)
| Variable | Qué es | Por defecto |
|---|---|---|
| `DATABASE_URL` | Conexión a la base de Citadent. **Secreto.** | (obligatoria) |
| `WA_WORKER_TOKEN` | Token compartido (≥16 caracteres) que Citadent envía como `Authorization: Bearer …`. **Secreto.** Sin token o muy corto: la API rechaza **todo**. | (obligatoria) |
| `WA_WORKER_HOST` | Interfaz donde escucha la API. | `127.0.0.1` |
| `WA_WORKER_PORT` | Puerto de la API. | `4010` |
| `WA_SESSIONS_DIR` | Carpeta de sesiones (credenciales sensibles). | `./sessions` |
| `WA_INTERACTIVE_COMPOSING_MIN_MS` / `_MAX_MS` | «Escribiendo…» antes de responder a quien acaba de escribir. | `800` / `1600` |
| `ANTHROPIC_API_KEY` | Opcional. Sin ella no hay asistente IA. | — |
| `WA_AI_MODEL` / `WA_AI_TIMEOUT_MS` | Modelo y espera máxima por llamada. | `claude-haiku-4-5-20251001` / `12000` |
| `WA_TICK_MS` | Cada cuánto corre el despachador (mín. 10 000). | `60000` |

En Citadent (servidor, nunca el navegador) se definen `WA_WORKER_TOKEN` (el mismo valor) y, si el worker no está en la misma máquina, `WA_WORKER_URL` (por defecto `http://127.0.0.1:4010`).

## Asistente IA (Fase 5.2)
- Requiere la migración 035, la clave en el worker y «Asistente IA» encendido en Ajustes → WhatsApp.
- En `odonto-demo` el contenedor del worker solo lee `/opt/odonto-demo/wa-worker.env` (no `.env`): `ANTHROPIC_API_KEY` y `WA_AI_MODEL` deben estar en ese archivo; después, `deploy-wa-worker`.
- Las respuestas a quien escribe salen de inmediato a cualquier hora (con topes, BAJA y modo prueba); los recordatorios conservan ventana 8–20 h y pausa de 8–20 s.
- El texto del paciente atendido por la IA se envía a Anthropic y se guarda 24 h en `wa_ai_messages`.
- La caché de prompt de Haiku 4.5 solo se activa si el prefijo (herramientas + instrucciones) llega a 4096 tokens.

## API interna (todas exigen `Authorization: Bearer <WA_WORKER_TOKEN>`)
| Método y ruta | Función |
|---|---|
| `GET /clinics/:id/status` | Estado de la sesión (sin credenciales). |
| `GET /clinics/:id/qr` | `{qr: "data:image/png;base64,…" \| null, state}` |
| `POST /clinics/:id/connect` | Arranca la sesión (genera QR si no está vinculada). |
| `POST /clinics/:id/regenerate-qr` | Nuevo QR (409 si ya está conectado). |
| `POST /clinics/:id/disconnect` | Logout y borra solo las credenciales de ese consultorio. |
| `POST /clinics/:id/enabled` `{"enabled": true\|false}` | «Automatización activa». |
| `POST /clinics/:id/dry-run` `{"dry_run": false}` | Sale del modo prueba. **Solo operación**: no está en la pantalla. |

## Cómo se pasa de dry-run a envío real (cuando haya aprobación)
1. Conectar el número por QR y comprobar en `wa_dispatch_log` que los simulacros son correctos.
2. `POST /clinics/<id>/dry-run` con `{"dry_run": false}` para ese consultorio. Los demás siguen en prueba.

## Seguridad
- Las credenciales de sesión no se registran, no van a la base ni al repositorio (`wa-worker/sessions/` en `.gitignore`); el proceso usa `umask 077`.
- `clinic_id` se valida (`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`) y la ruta se comprueba dentro de la raíz de sesiones.
- Los logs llevan ids y contadores, nunca teléfonos ni texto de mensajes.
- Riesgo conocido: Baileys es un cliente **no oficial** y el número puede ser suspendido por WhatsApp; por eso los topes son bajos y todo empieza en dry-run.

## Pruebas
```bash
npm test          # sin conexión a WhatsApp real: sockets y base simulados
npm run typecheck
```

- Sedes (migraciones 036 y 037): con 2+ sedes activas, el flujo sin IA pregunta la sede (lista numerada) antes de confirmar y permite cambiarla («cambiar de sede»). Reprogramar conserva la sede.
