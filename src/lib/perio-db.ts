/**
 * Periodontograma en la base. Mismos permisos que el odontograma (solo el odontólogo). El borrador se guarda por
 * cambios sueltos, así dos pestañas o un reintento no se pisan; cerrado ya no se toca.
 */
import { audit, newId, sha256, User, UserError } from "./core";
import { requireClinico } from "./permisos";
import { Query, sql, transaction } from "./db";
import { datosDe, doctorDe, huellaMedico } from "./doctors";
import { chartState } from "./odontogram";
import { aplicar, Cambio, cambioMalo, Datos, PREFS, Prefs } from "./perio";
import { nombreDeEntonces } from "./nombres";

export type Revision = {
  id: string; datos: Datos; version: number; creada: Date; cerrada: Date | null; autor: string; firmante: string | null; intacta: boolean;
  /** «Atendido por»; vacío = el dueño. Quien firma es `firmante`. */
  medico: string | null; medicoNombre: string | null; medicoEspecialidad: string | null;
};
type Fila = { id: string; data: string; version: number; created_at: Date; closed_at: Date | null; closed_by: string | null; hash: string | null; patient_id: string; autor: string; firmante: string | null; doctor_id: string | null; doctor_name: string | null; doctor_specialty: string | null };

const huella = (patientId: string, firmanteId: string, cerrada: Date, data: string, medico: string[]) =>
  sha256(JSON.stringify([patientId, firmanteId, cerrada.toISOString(), data, ...medico]));

const revision = (f: Fila): Revision => ({
  id: f.id, datos: JSON.parse(f.data) as Datos, version: f.version, creada: new Date(f.created_at), autor: f.autor, firmante: f.firmante, medico: f.doctor_id, medicoNombre: f.doctor_name, medicoEspecialidad: f.doctor_specialty,
  cerrada: f.closed_at ? new Date(f.closed_at) : null,
  intacta: !f.closed_at || f.hash === huella(f.patient_id, f.closed_by!, new Date(f.closed_at), f.data, huellaMedico(f.doctor_id, f.doctor_name, f.doctor_specialty)),
});

/** De la más nueva a la más vieja. */
export async function revisiones(user: User, patientId: string): Promise<Revision[]> {
  requireClinico(user);
  const filas = await sql<Fila>(
    `select e.id, e.data, e.version, e.created_at, e.closed_at, e.closed_by, e.hash, e.patient_id, e.doctor_id, e.doctor_name, e.doctor_specialty, ${nombreDeEntonces("a.id", "a.full_name", "e.created_at")} as autor, ${nombreDeEntonces("c.id", "c.full_name", "e.closed_at")} as firmante
     from perio_exams e join users a on a.id=e.author_id left join users c on c.id=e.closed_by
     where e.clinic_id=$1 and e.patient_id=$2 order by e.seq desc`,
    [user.clinicId, patientId],
  );
  return filas.map(revision);
}

/** Devuelve el borrador del paciente o abre uno nuevo con los ausentes e implantes del odontograma (que no se toca). */
export function abrirRevision(user: User, patientId: string): Promise<string> {
  requireClinico(user);
  return transaction(async (query) => {
    if (!(await query("select 1 from patients where id=$1 and clinic_id=$2 for update", [patientId, user.clinicId])).length) {
      throw new UserError("Paciente no encontrado.");
    }
    const [ya] = await query<{ id: string }>("select id from perio_exams where clinic_id=$1 and patient_id=$2 and closed_at is null", [user.clinicId, patientId]);
    if (ya) return ya.id;
    const marcas = await query<{ tooth: number; surface: null; condition: string }>(
      "select tooth, surface, condition from tooth_records where clinic_id=$1 and patient_id=$2 order by seq",
      [user.clinicId, patientId],
    );
    const cambios: Cambio[] = [...chartState(marcas)].flatMap(([t, e]): Cambio[] =>
      e.whole === "ausente" ? [[`${t}.missing`, true]] : e.whole === "implante" ? [[`${t}.implant`, true]] : []);
    const id = newId("per");
    await query("insert into perio_exams (id, clinic_id, patient_id, author_id, data) values ($1,$2,$3,$4,$5)",
      [id, user.clinicId, patientId, user.id, JSON.stringify(aplicar({}, cambios.filter((c) => !cambioMalo(c))))]);
    await audit(query, user, "periodontograma_abierto", "perio", id);
    return id;
  });
}

async function filaDe(query: Query, user: User, patientId: string, id: string) {
  const [f] = await query<{ data: string; version: number; closed_at: Date | null }>(
    "select data, version, closed_at from perio_exams where id=$1 and clinic_id=$2 and patient_id=$3 for update",
    [id, user.clinicId, patientId],
  );
  if (!f) throw new UserError("Revisión no encontrada.");
  return f;
}

export type Guardado = { datos: Datos; version: number; cerrada: boolean };

/** Aplica los cambios sobre lo que haya en la base y devuelve el resultado unido. Sin cambios, solo lo lee. */
export function guardar(user: User, patientId: string, id: string, cambios: unknown): Promise<Guardado> {
  requireClinico(user);
  if (!Array.isArray(cambios) || cambios.length > 2000) throw new UserError("Demasiados cambios o forma no válida.");
  const malo = cambios.map(cambioMalo).find(Boolean);
  if (malo) throw new UserError(malo);
  return transaction(async (query) => {
    const f = await filaDe(query, user, patientId, id);
    const datos = JSON.parse(f.data) as Datos;
    if (f.closed_at) return { datos, version: f.version, cerrada: true };
    const nuevos = aplicar(datos, cambios as Cambio[]);
    const texto = JSON.stringify(Object.fromEntries(Object.entries(nuevos).sort(([a], [b]) => (a < b ? -1 : 1))));
    if (texto === JSON.stringify(Object.fromEntries(Object.entries(datos).sort(([a], [b]) => (a < b ? -1 : 1))))) {
      return { datos, version: f.version, cerrada: false };
    }
    await query("update perio_exams set data=$2, version=version+1, updated_at=now() where id=$1", [id, texto]);
    return { datos: nuevos, version: f.version + 1, cerrada: false };
  });
}

/** Congela lo que el odontólogo está viendo: si otra pestaña cambió algo, no cierra. */
export function cerrar(user: User, patientId: string, id: string, version: number, medico?: string) {
  requireClinico(user);
  return transaction(async (query) => {
    const f = await filaDe(query, user, patientId, id);
    if (f.closed_at) throw new UserError("Esta revisión ya está cerrada.");
    if (f.version !== version) throw new UserError("La revisión cambió en otra pantalla. Revísala y vuelve a cerrarla.");
    if (!Object.keys(JSON.parse(f.data) as Datos).some((k) => k.endsWith(".pd"))) throw new UserError("Anota al menos un sondaje antes de cerrar.");
    const ahora = new Date();
    const doctorId = user.doctorId ?? (await doctorDe(query, user, medico));
    const firma = await datosDe(query, user, doctorId);
    await query("update perio_exams set closed_at=$2, closed_by=$3, hash=$4, doctor_id=$5, doctor_name=$6, doctor_specialty=$7, updated_at=$2 where id=$1",
      [id, ahora.toISOString(), user.id, huella(patientId, user.id, ahora, f.data, huellaMedico(doctorId, firma.nombre, firma.especialidad)), doctorId, firma.nombre, firma.especialidad]);
    await audit(query, user, "periodontograma_cerrado", "perio", id);
  });
}

/** Solo un borrador: lo cerrado es parte de la historia. */
export function descartar(user: User, patientId: string, id: string) {
  requireClinico(user);
  return transaction(async (query) => {
    if ((await filaDe(query, user, patientId, id)).closed_at) throw new UserError("Una revisión cerrada no se borra.");
    await query("delete from perio_exams where id=$1 and closed_at is null", [id]);
    await audit(query, user, "periodontograma_descartado", "perio", id);
  });
}

export function anotar(user: User, patientId: string, id: string, texto: string) {
  requireClinico(user);
  const body = texto.trim().slice(0, 4000);
  if (!body) throw new UserError("Escriba la nota aclaratoria.");
  return transaction(async (query) => {
    if (!(await filaDe(query, user, patientId, id)).closed_at) throw new UserError("La revisión está abierta: corrígela directamente.");
    await query("insert into perio_addenda (id, clinic_id, exam_id, author_id, body) values ($1,$2,$3,$4,$5)", [newId("adp"), user.clinicId, id, user.id, body]);
    await audit(query, user, "adenda_creada", "perio", id);
  });
}

export async function notas(user: User, id: string): Promise<{ id: string; body: string; created_at: Date; autor: string }[]> {
  requireClinico(user);
  return sql(
    `select n.id, n.body, n.created_at, ${nombreDeEntonces("u.id", "u.full_name", "n.created_at")} as autor from perio_addenda n join users u on u.id=n.author_id
     where n.clinic_id=$1 and n.exam_id=$2 order by n.seq`,
    [user.clinicId, id],
  );
}

export async function preferencias(user: User): Promise<Prefs> {
  const [f] = await sql<{ perio_prefs: string }>("select perio_prefs from clinics where id=$1", [user.clinicId]);
  return leerPrefs(JSON.parse(f?.perio_prefs || "{}") as Record<string, unknown>);
}

/** Cualquier valor que no sea uno conocido queda en el de fábrica. */
const leerPrefs = (p: Record<string, unknown>): Prefs => ({
  signo: p.signo === "negativo" ? "negativo" : PREFS.signo,
  orden: p.orden === "diente" ? "diente" : PREFS.orden,
  sangrado: p.sangrado === "despues" ? "despues" : PREFS.sangrado,
});

export function guardarPreferencias(user: User, datos: Record<string, unknown>) {
  requireClinico(user);
  const prefs = JSON.stringify(leerPrefs(datos));
  return transaction(async (query) => {
    await query("update clinics set perio_prefs=$2 where id=$1", [user.clinicId, prefs]);
    await audit(query, user, "preferencias_periodontograma", "clinic", user.clinicId, prefs);
  });
}
