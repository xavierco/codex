/**
 * Avisos fuera de la app sobre una solicitud. Nunca llevan el texto del caso ni datos de pacientes; el correo lleva como
 * mucho un botón a la propia app, sin datos ni seguimiento.
 * «respuesta»: uno, a los 2 minutos, si no se leyó en el chat. «falta_info» (soporte preguntó algo): como mucho tres,
 * mientras la solicitud siga esperando al cliente: a los 2 minutos (15 si lo leyó), a la hora y al día siguiente,
 * estos dos solo de 8:00 a 20:00 del país del teléfono.
 * Canal: WhatsApp si está activo y aceptado; si lo rechaza, correo. Nunca los dos: si Meta no contesta, se espera su
 * resultado o el plazo. Un envío de correo que falla se reintenta una sola vez, con la misma clave de idempotencia.
 */
import { anotarFalla, codigoDe, purgarFallas } from "@/lib/fallas";
import { contactoDe } from "@/lib/accounts";
import { carta } from "@/lib/correo-plantilla";
import { sql } from "@/lib/db";
import { correoDe, puedeAvisarPorCorreo, reservarAviso } from "@/lib/email-reset";
import { correoActivo, enviarCorreo } from "@/lib/mail";
import { shortName } from "@/lib/messages";
import { addDays, TZ } from "@/lib/time";
import { sendTemplate } from "@/lib/whatsapp/client";
import { canReply } from "@/lib/whatsapp/queue";
import { sanitizeVar } from "@/lib/whatsapp/templates";
import { borrarAntiguos } from "./chat";

export type TipoAviso = "respuesta" | "falta_info";

const MIN = 60_000;
const REINTENTO_MS = 2 * MIN;
export const PLAZO_WHATSAPP_MS = 10 * MIN;

/** Los textos, tal como hay que aprobarlos en Meta (categoría utility, idioma es). {{1}} nombre, {{2}} n.º. */
// El idioma va con cada plantilla (Meta exige el que se le dio al registrarla); WHATSAPP_TEMPLATE_LANG no lo cambia.
export const PLANTILLAS_SOPORTE: Record<TipoAviso, { name: string; language: string; text: string }> = {
  respuesta: { name: "soporte_respuesta", language: "es_CO", text: "Hola {{1}}, tu solicitud de soporte n.º {{2}} tiene novedades. Entra a Citadent y abre Soporte 24/7 para verla." },
  falta_info: { name: "soporte_falta_info", language: "es", text: "Hola {{1}}, para resolver tu solicitud n.º {{2}} nos falta un dato. Entra a Citadent, abre Soporte 24/7 y responde ahí." },
};

const CORREOS: Record<TipoAviso, { asunto: (n: string) => string; texto: (n: string) => string; boton: string }> = {
  respuesta: { asunto: (n) => `Respuesta a tu solicitud ${n}`, texto: (n) => `Ya tenemos una respuesta a tu solicitud de soporte n.º ${n}. Puedes verla en Citadent, en la opción Soporte 24/7.`, boton: "Ver la respuesta" },
  falta_info: { asunto: (n) => `Nos falta un dato para tu solicitud ${n}`, texto: (n) => `Para seguir con tu solicitud n.º ${n} necesitamos que nos respondas una pregunta en Soporte 24/7.`, boton: "Responder" },
};

/** «incierto»: no se sabe si salió. */
type Envio = { resultado: "ok" | "fallo" | "incierto"; wamid?: string };
type Canal = {
  nombre: "correo" | "WhatsApp";
  /** ¿Se usaría de verdad para esta cuenta, ahora? */
  disponible(userId: string): Promise<boolean>;
  /** reintento: el cupo del correo ya se tomó en el primer intento. */
  enviar(userId: string, tipo: TipoAviso, numero: string, clave: string, reintento?: boolean): Promise<Envio>;
};

const correo: Canal = {
  nombre: "correo",
  disponible: async (userId) => correoActivo() && Boolean((await correoDe(userId)).correo) && (await puedeAvisarPorCorreo(userId)),
  async enviar(userId, tipo, numero, clave, reintento = false) {
    const { correo: para } = await correoDe(userId); // solo un correo confirmado
    if (!correoActivo() || !para || (!reintento && !(await reservarAviso(userId)))) return { resultado: "fallo" };
    const [{ full_name }] = await sql<{ full_name: string }>("select full_name from users where id=$1", [userId]);
    const { asunto, texto, boton } = CORREOS[tipo];
    const cuerpo = carta({ nombre: full_name, parrafos: [texto(numero)], boton, porQue: "Recibes este correo porque abriste una solicitud de soporte en Citadent." });
    const salio = await enviarCorreo({ para, asunto: asunto(numero), ...cuerpo, idempotencia: clave, intentos: 1 });
    return { resultado: salio ? "ok" : "fallo" };
  },
};

/** Móvil (formato de la API, sin +) de quien aceptó avisos por WhatsApp, si WhatsApp está encendido para soporte. */
async function movilWhatsapp(userId: string): Promise<string | null> {
  // SUPPORT_WHATSAPP_ENABLED se enciende cuando Meta apruebe las plantillas. En dryrun no se ofrece: no saldría nada.
  if (process.env.SUPPORT_WHATSAPP_ENABLED !== "true" || process.env.WHATSAPP_MODE !== "live") return null;
  const { phone, acepta } = await contactoDe(userId);
  return phone && acepta && canReply(phone.slice(1)) ? phone.slice(1) : null;
}

const whatsapp: Canal = {
  nombre: "WhatsApp",
  disponible: async (userId) => (await movilWhatsapp(userId)) !== null,
  async enviar(userId, tipo, numero, clave) {
    const to = await movilWhatsapp(userId);
    if (!to) return { resultado: "fallo" };
    const [{ full_name }] = await sql<{ full_name: string }>("select full_name from users where id=$1", [userId]);
    const parameters = [shortName(full_name), numero].map((text) => ({ type: "text" as const, text: sanitizeVar(text) }));
    const enviado = await sendTemplate({
      messaging_product: "whatsapp", to, type: "template",
      template: { name: PLANTILLAS_SOPORTE[tipo].name, language: { code: PLANTILLAS_SOPORTE[tipo].language }, components: [{ type: "body", parameters }] },
      biz_opaque_callback_data: clave, // vuelve en los estados del webhook, aunque no llegue la respuesta del envío
    });
    if (enviado.ok) return { resultado: "ok", wamid: enviado.wamid };
    return { resultado: enviado.incierto ? "incierto" : "fallo" };
  },
};

const CANALES = [whatsapp, correo]; // en orden de preferencia

/** El canal por el que de verdad se avisará a esta cuenta; null = solo en la app. */
export async function canalDe(userId: string): Promise<Canal["nombre"] | null> {
  for (const canal of CANALES) if (await canal.disponible(userId)) return canal.nombre;
  return null;
}

/** Justo antes de salir: ¿todavía tiene sentido? (no lo leyó ni contestó, sigue esperándole, no está escribiendo). */
async function sigueVigente(messageId: string): Promise<boolean> {
  return (
    await sql(
      `select 1 from support_messages m join support_tickets t on t.id = m.ticket_id where m.id=$1 and t.cierre_preguntado_at is null
         and case when (select tipo from support_avisos a where a.message_id = m.id limit 1) = 'falta_info' then t.status = 'espera_cliente' else m.read_at is null end
         and not exists (select 1 from support_messages u where u.chat_id = m.chat_id and u.role='usuario' and u.created_at > now() - interval '2 minutes' and u.created_at > m.created_at)`,
      [messageId],
    )
  ).length > 0;
}

/** Prueba los canales disponibles; pasa al siguiente solo si el anterior seguro que no salió. */
async function mandar(messageId: string, userId: string, tipo: TipoAviso, numero: string, clave: string, canales = CANALES): Promise<Envio & { canal: string }> {
  let canal = "ninguno";
  for (const c of canales) {
    if (!(await c.disponible(userId))) continue;
    if (!(await sigueVigente(messageId))) return { canal: "omitido", resultado: "fallo" };
    canal = c.nombre;
    const envio = await c.enviar(userId, tipo, numero, clave).catch((): Envio => ({ resultado: "fallo" }));
    if (envio.resultado !== "fallo") return { canal, ...envio };
  }
  return { canal, resultado: "fallo" };
}

// Horario de los recordatorios: el del país del teléfono de la cuenta (sin teléfono, Caracas). Ninguno cambia de hora.
const ZONAS = { "58": { tz: TZ, desfase: "-04:00" }, "57": { tz: "America/Bogota", desfase: "-05:00" } };
export const zonaDe = (telefono: string | null) => ZONAS[telefono?.startsWith("+57") ? "57" : "58"];
type Zona = ReturnType<typeof zonaDe>;

const horaEn = (t: Date, z: Zona) => new Intl.DateTimeFormat("en-GB", { timeZone: z.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
export const enHorario = (t: Date, z: Zona = zonaDe(null)) => horaEn(t, z) >= "08:00" && horaEn(t, z) < "20:00";
function dentroDelHorario(t: Date, z: Zona): Date {
  if (enHorario(t, z)) return t;
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: z.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  return new Date(`${horaEn(t, z) < "08:00" ? dia : addDays(dia, 1)}T08:00:00${z.desfase}`);
}

/** Cuándo toca cada aviso de un mensaje. */
export function cuando(tipo: TipoAviso, creado: Date, leido: boolean, z: Zona = zonaDe(null)): Date[] {
  const tras = (minutos: number) => new Date(creado.getTime() + minutos * MIN);
  if (tipo === "respuesta") return [tras(2)];
  return [tras(leido ? 15 : 2), dentroDelHorario(tras(60), z), dentroDelHorario(tras(24 * 60), z)];
}

type Fila = { message_id: string; paso: number };
/** Anota el resultado y, si hace falta, cuándo volver sobre él. */
async function anotar({ message_id, paso }: Fila, envio: Envio & { canal: string }, ahora: Date, reintentar: boolean) {
  const espera = envio.resultado === "incierto" ? PLAZO_WHATSAPP_MS : envio.resultado === "fallo" && envio.canal === "correo" && reintentar ? REINTENTO_MS : null;
  await sql("update support_avisos set canal=$3, ok=$4, pendiente_hasta=$5, wamid=$6 where message_id=$1 and paso=$2", [
    message_id, paso, envio.canal, envio.resultado === "ok", espera === null ? null : new Date(ahora.getTime() + espera).toISOString(), envio.wamid ?? null,
  ]);
}

/** Reintentos de correo y avisos de WhatsApp que fallaron o no confirmaron a tiempo. */
async function repasar(ahora: Date): Promise<number> {
  const filas = await sql<Fila & { ticket_id: string; numero: string; canal: string; tipo: TipoAviso; user_id: string; vigente: boolean }>(
    `select a.message_id, a.paso, a.ticket_id, t.numero, a.canal, a.tipo, t.user_id,
            case when a.tipo = 'falta_info' then t.status = 'espera_cliente' else m.read_at is null end as vigente
     from support_avisos a join support_messages m on m.id = a.message_id join support_tickets t on t.id = a.ticket_id
     join users u on u.id = t.user_id and u.active where a.pendiente_hasta <= $1`,
    [ahora.toISOString()],
  );
  let enviados = 0;
  for (const f of filas) {
    const porWhatsapp = f.canal === "WhatsApp"; // pasa a correo
    // La fila se toma antes de enviar: solo una vuelta o instancia lo hace.
    const [mia] = await sql(
      `update support_avisos set pendiente_hasta=null, intentos=$3 where message_id=$1 and paso=$2 and pendiente_hasta <= $4 returning paso`,
      [f.message_id, f.paso, porWhatsapp ? 1 : 2, ahora.toISOString()],
    );
    if (!mia || !f.vigente) continue;
    const clave = `soporte-${f.message_id}-${f.paso}`;
    if (porWhatsapp) {
      if (!(await correo.disponible(f.user_id))) continue;
      const envio = await mandar(f.message_id, f.user_id, f.tipo, f.numero, clave, [correo]);
      await anotar(f, envio, ahora, true);
      if (envio.resultado === "ok") enviados++;
    } else {
      if (!(await sigueVigente(f.message_id))) continue;
      const envio = await correo.enviar(f.user_id, f.tipo, f.numero, clave, true).catch((): Envio => ({ resultado: "fallo" }));
      await anotar(f, { canal: "correo", ...envio }, ahora, false);
      if (envio.resultado === "ok") enviados++;
    }
  }
  return enviados;
}

type Pendiente = { id: string; ticket_id: string; numero: string; avisar: TipoAviso; created_at: Date | string; leido: boolean; user_id: string; phone: string | null; status: string; hecho: number };

/** Envía lo que toque ahora. Devuelve cuántos avisos salieron. */
export async function enviarAvisos(ahora: Date = new Date()): Promise<number> {
  let enviados = await repasar(ahora);
  const pendientes = await sql<Pendiente>(
    `select m.id, m.ticket_id, t.numero, m.avisar, m.created_at, m.read_at is not null as leido, c.user_id, u.phone, t.status,
            coalesce((select max(paso) from support_avisos a where a.message_id = m.id), 0)::int as hecho
     from support_messages m join support_chats c on c.id = m.chat_id join users u on u.id = c.user_id and u.active
     join support_tickets t on t.id = m.ticket_id where m.avisar is not null`,
  );
  const terminar = async (p: Pendiente) => {
    await sql("update support_messages set avisar=null where id=$1", [p.id]);
  };
  for (const p of pendientes) {
    // Contestó o se cerró (falta un dato), o ya lo leyó (respuesta): no hay nada que avisar.
    if (p.avisar === "falta_info" ? p.status !== "espera_cliente" : p.leido) {
      await terminar(p);
      continue;
    }
    const zona = zonaDe(p.phone);
    const pasos = cuando(p.avisar, new Date(p.created_at), p.leido, zona);
    // Si se juntaron varios (app apagada), sale uno solo: el último que toca.
    const toca = pasos.reduce((n, fecha, i) => (ahora >= fecha && (i === 0 || enHorario(ahora, zona)) ? i + 1 : n), 0);
    let mio = false;
    for (let paso = p.hecho + 1; paso <= toca; paso++) {
      // La fila es el permiso de envío: solo una vuelta o instancia consigue insertarla.
      const filas = await sql("insert into support_avisos (message_id, paso, ticket_id, at, tipo) values ($1,$2,$3,$4,$5) on conflict do nothing returning paso", [p.id, paso, p.ticket_id, ahora.toISOString(), p.avisar]);
      mio = paso === toca && filas.length > 0;
    }
    if (mio) {
      const envio = await mandar(p.id, p.user_id, p.avisar, p.numero, `soporte-${p.id}-${toca}`);
      await anotar({ message_id: p.id, paso: toca }, envio, ahora, true);
      if (envio.resultado === "ok") enviados++;
    }
    if (Math.max(toca, p.hecho) >= pasos.length) {
      await terminar(p);
      // Sin más recordatorios: queda en pausa. No se cierra ni avisa a soporte.
      if (p.avisar === "falta_info") await sql("update support_tickets set pausa_at=$2 where id=$1 and status='espera_cliente'", [p.ticket_id, ahora.toISOString()]);
    }
  }
  return enviados;
}

const reloj = globalThis as unknown as { __avisosSoporte?: ReturnType<typeof setInterval> };

export function iniciarAvisos(cadaMs = 30_000) {
  reloj.__avisosSoporte ??= setInterval(() => {
    const fallo = (que: string) => (e: unknown) => {
      console.error(que, e instanceof Error ? e.name : "");
      void anotarFalla({ tipo: "soporte", codigo: codigoDe(e) });
    };
    enviarAvisos().catch(fallo("aviso de soporte: fallo"));
    void purgarFallas().catch(() => {});
    // Sin esperar a que alguien escriba en el chat.
    borrarAntiguos().catch(fallo("borrado de chats: fallo"));
  }, cadaMs);
  reloj.__avisosSoporte.unref?.();
}
