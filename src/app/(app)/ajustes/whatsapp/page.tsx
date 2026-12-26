import Link from "next/link";
import { waAiAction, waConnectAction, waDisconnectAction, waOptionsAction, waRegenerateAction, waToggleAction } from "@/app/whatsapp-web-actions";
import ActionForm from "@/components/ActionForm";
import FichaIA from "@/components/FichaIA";
import RefrescarCada from "@/components/RefrescarCada";
import { requirePermiso } from "@/lib/guardas";
import { waWebView } from "@/lib/whatsapp/web";

export const dynamic = "force-dynamic";

const ESTADO: Record<string, { texto: string; clase: string }> = {
  disconnected: { texto: "Desconectado", clase: "warn" },
  qr: { texto: "Esperando QR", clase: "warn" },
  connected: { texto: "Conectado", clase: "ok" },
  paused: { texto: "En pausa", clase: "warn" },
  error: { texto: "Con problemas (reintentando)", clase: "error" },
};

const AVISOS: Record<string, string> = {
  qr_expirado: "El código QR venció sin escanearse. Toca «Conectar» para generar uno nuevo.",
  sesion_cerrada: "Se cerró la sesión desde el teléfono. Hay que escanear un QR nuevo.",
  sesion_reemplazada: "Otro equipo tomó esta sesión. Revisa «Dispositivos vinculados» en el teléfono antes de reintentar.",
  numero_bloqueado: "WhatsApp rechazó este número. No insistas: avisa a soporte.",
  sin_reconexion: "No se pudo reconectar. Revisa el internet y toca «Reintentar conexión».",
  freno_automatico: "Varios envíos fallaron seguidos y se apagó la automatización. Revisa el teléfono y enciéndela de nuevo.",
};

const fecha = (iso: string) => new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

export default async function ConectarWhatsAppPage() {
  const user = await requirePermiso("/ajustes/whatsapp");
  const v = await waWebView(user);
  const estado = ESTADO[v.state] ?? ESTADO.disconnected;
  return (
    <div className="stack">
      <p><Link href="/ajustes">‹ Ajustes</Link></p>
      <h1>Conectar WhatsApp</h1>
      <RefrescarCada segundos={!v.workerUp || v.state === "connected" ? 30 : v.state === "qr" ? 5 : 10} />
      {!v.workerUp && (
        <p className="notice warn" role="status">El servicio de WhatsApp no responde ahora. Lo que ves es lo último que se guardó; los botones funcionarán cuando vuelva.</p>
      )}
      {v.dryRun && (
        <p className="notice warn" role="status"><strong>Modo prueba (dry-run):</strong> los mensajes se simulan y se registran, pero no se envían por WhatsApp.</p>
      )}
      <section className="card stack">
        <h2>Estado</h2>
        <p><span className={`notice ${estado.clase}`}>{estado.texto}</span></p>
        {v.state === "connected" && (
          <p className="muted">
            {v.phone ? <>Número: <strong>+{v.phone}</strong><br /></> : null}
            {v.lastConnectedAt ? <>Última conexión: {fecha(v.lastConnectedAt)}</> : null}
          </p>
        )}
        {v.state !== "connected" && v.lastConnectedAt && <p className="muted">Última conexión: {fecha(v.lastConnectedAt)}</p>}
        {v.state === "qr" && (
          v.qr ? (
            <div className="stack">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={v.qr} alt="Código QR para vincular WhatsApp" width={280} height={280} style={{ maxWidth: "100%", height: "auto" }} />
              <p className="muted small">En el teléfono del consultorio: WhatsApp → Ajustes → Dispositivos vinculados → Vincular un dispositivo. El código cambia cada pocos segundos; la pantalla lo actualiza sola.</p>
            </div>
          ) : <p className="muted">{v.workerUp ? "Preparando el código QR… Si no aparece en medio minuto, toca «Volver a generar QR»." : "El código QR no se puede mostrar mientras el servicio no responda."}</p>
        )}
        {v.lastError && v.state !== "connected" && (
          <p className="notice warn">{AVISOS[v.lastError] ?? `Se perdió la conexión; se reintenta sola. (Código: ${v.lastError})`}</p>
        )}
        <div className="actions">
          {v.state !== "connected" && v.state !== "qr" && v.state !== "paused" && (
            <ActionForm action={waConnectAction} submit={v.state === "error" ? "Reintentar conexión" : "Conectar / Generar QR"} className="inline" buttonClass="button primary grow" />
          )}
          {v.state === "qr" && <ActionForm action={waRegenerateAction} submit="Volver a generar QR" className="inline" buttonClass="button grow" />}
          {v.state !== "disconnected" && (
            <ActionForm action={waDisconnectAction} submit="Desconectar" className="inline" buttonClass="button danger grow" confirm="¿Desconectar el WhatsApp de este consultorio? Tendrás que escanear un QR nuevo para volver a conectarlo." />
          )}
        </div>
      </section>
      <section className="card stack">
        <h2>Automatización activa</h2>
        <p className="muted">
          {v.enabled ? "Encendida" : "Apagada"}. Envía recordatorios y avisos de cancelación solo a pacientes que aceptaron WhatsApp y respeta BAJA. Si responden «sí» a un recordatorio, la cita se confirma sola; si responden «no», se les pregunta y solo se cancela cuando confirman con 1 o CANCELAR (2 mantiene la cita y 3 ofrece otros horarios). Si el consultorio ya les escribió a mano, un «sí» o «no» suelto no actúa. En modo prueba la agenda no cambia. Lo que no esté claro lo atiende recepción directamente desde el WhatsApp del consultorio.
          Horario: {v.windowStart}:00 a {v.windowEnd}:00 (hora de Venezuela). Máximo {v.maxPerHour} por hora y {v.maxPerDay} por día.
        </p>
        <ActionForm action={waToggleAction} submit={v.enabled ? "Apagar automatización" : "Encender automatización"} buttonClass={v.enabled ? "button" : "button primary"}>
          <input type="hidden" name="enabled" value={v.enabled ? "false" : "true"} />
        </ActionForm>
      </section>
      <section className="card stack">
        <h2>Encuestas y avisos</h2>
        <p className="muted">Con las encuestas, después de cada recordatorio el paciente puede tocar «Confirmar cita», «Reprogramar» o «Cancelar cita». También puede seguir respondiendo por texto.</p>
        <ActionForm action={waOptionsAction} submit="Guardar opciones">
          <label><input type="checkbox" role="switch" name="use_polls" defaultChecked={v.usePolls} /> Encuestas interactivas (Polls)</label>
          <label>Correo para alertas de desconexión (opcional)
            <input type="email" name="alert_email" maxLength={254} defaultValue={v.alertEmail} />
          </label>
          <p className="muted small">El correo queda guardado; por ahora el aviso aparece solo en el panel, todavía no se envía por correo.</p>
        </ActionForm>
      </section>
      <section className="card stack">
        <h2>Asistente IA</h2>
        <p className="muted">
          Contesta los mensajes en texto libre con los datos del consultorio y la agenda. Requiere la automatización encendida. Si falla o se alcanza el límite, se sigue como siempre.
          Los mensajes del paciente que atiende se envían a Anthropic (Claude) para redactar la respuesta.
        </p>
        <p className="muted small">
          Clave de Anthropic en el servidor: <strong>{v.aiKeyConfigured === null ? "sin verificar" : v.aiKeyConfigured ? "configurada" : "no configurada"}</strong>. Turnos usados hoy: {v.aiTurnsToday} de {v.aiDailyLimit}.
        </p>
        <ActionForm action={waAiAction} submit="Guardar asistente">
          <label><input type="checkbox" name="ai_enabled" defaultChecked={v.aiEnabled} /> Asistente IA (Claude Haiku)</label>
          <FichaIA valor={v.aiKnowledge} />
          <label>Límite diario de turnos
            <input type="number" name="ai_daily_limit" min={0} max={5000} step={1} defaultValue={v.aiDailyLimit} />
          </label>
        </ActionForm>
      </section>
    </div>
  );
}
