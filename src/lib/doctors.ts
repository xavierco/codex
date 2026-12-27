/**
 * Médicos del consultorio: el dueño y una lista que manejan el dueño o un Admin. Cada uno puede tener usuario, con rol
 * Admin o Asistencial (permisos.ts). Lo que alguien escribe queda firmado por su usuario; sin cuenta, el médico
 * elegido es solo «Atendido por».
 */
import { corregirContacto, crearInvitado, leerCuentaNueva, revisar, usuarioValido } from "./accounts";
import { audit, newId, User, UserError } from "./core";
import { requireAdmin } from "./permisos";
import { enviarInvitacion, normalizarCorreo } from "./email-reset";
import { Query, sql, transaction } from "./db";
import { anotarNombre } from "./nombres";
import { conTrato, separarTrato } from "./trato";
import { BUSY } from "./statuses";
import { addDays, caracasInstant, dateKey } from "./time";

export const SPECIALTIES = ["Odontología general", "Odontopediatría", "Ortodoncia", "Rehabilitación oral", "Periodoncia", "Endodoncia", "Cirugía oral", "Otra"];

/** El dueño va con id "" (en la base, doctor_id vacío). `color` es fijo por orden de alta. */
export type Medico = {
  id: string; nombre: string; especialidad: string; activo: boolean; color: number;
  /** Cómo se llamaba hasta cada fecha, de la más vieja a la más nueva. */
  antes: { hasta: Date; nombre: string; especialidad: string }[];
};

export async function medicos(user: Pick<User, "clinicId">, query: Query = sql): Promise<Medico[]> {
  const [dueno] = await query<{ id: string; full_name: string; specialty: string }>("select id, full_name, specialty from users where clinic_id=$1 and role='odontologo' order by created_at limit 1", [user.clinicId]);
  const cambios = await query<{ person_id: string; full_name: string; specialty: string; until: Date }>(
    "select person_id, full_name, specialty, until from name_history where clinic_id=$1 order by until, seq",
    [user.clinicId],
  );
  const antes = (persona: string | undefined) => cambios.filter((h) => h.person_id === persona).map((h) => ({ hasta: new Date(h.until), nombre: h.full_name, especialidad: h.specialty }));
  const lista = await query<{ id: string; full_name: string; specialty: string; active: boolean }>(
    "select id, full_name, specialty, active from doctors where clinic_id=$1 order by created_at, id",
    [user.clinicId],
  );
  return [
    { id: "", nombre: dueno?.full_name ?? "", especialidad: dueno?.specialty ?? "", activo: true, color: 0, antes: antes(dueno?.id) },
    ...lista.map((d, i) => ({ id: d.id, nombre: d.full_name, especialidad: d.specialty, activo: d.active, color: (i % 5) + 1, antes: antes(d.id) })),
  ];
}

export const hayVarios = (todos: Medico[]) => todos.filter((m) => m.activo).length > 1;

/** Lo que ofrece un formulario: los activos y el que ya tenga el registro. Vacío = no se pregunta (un solo médico). */
export function elegibles(todos: Medico[], actual: string | null = null): Medico[] {
  const lista = todos.filter((m) => m.activo || m.id === actual);
  return lista.length > 1 ? lista : [];
}

/** «Atendido por»: solo con varios médicos, o si el registro es de otro que el dueño. Desactivarlo no lo borra. */
export function atendio(todos: Medico[], id: string | null): string | null {
  if (!id && !hayVarios(todos)) return null;
  return todos.find((m) => m.id === (id ?? ""))?.nombre ?? null;
}

/** Nombre y especialidad de ahora, para guardarlos junto a lo que se firma. */
export async function datosDe(query: Query, user: Pick<User, "clinicId">, doctorId: string | null): Promise<{ nombre: string; especialidad: string }> {
  const m = (await medicos(user, query)).find((x) => x.id === (doctorId ?? ""));
  return { nombre: m?.nombre ?? "", especialidad: m?.especialidad ?? "" };
}

export const conEspecialidad = (nombre: string, especialidad: string | null) => (especialidad ? `${nombre} (${especialidad})` : nombre);

/** Cómo se llamaba en esa fecha (para registros firmados sin el nombre guardado). */
export function deEntonces(m: Medico, fecha: Date): { nombre: string; especialidad: string } {
  return m.antes.find((h) => h.hasta > fecha) ?? m;
}

/** Como `atendio`, para lo ya firmado: lo que se guardó entonces; sin dato guardado, como se llamaba en esa fecha. */
export function firmado(todos: Medico[], id: string | null, nombre: string | null, especialidad: string | null, fecha: Date): string | null {
  if (atendio(todos, id) === null) return null;
  if (nombre) return conEspecialidad(nombre, especialidad);
  const antes = deEntonces(todos.find((m) => m.id === (id ?? ""))!, fecha);
  return conEspecialidad(antes.nombre, antes.especialidad);
}

/** Lo que entra en la huella de evoluciones y periodontogramas. Lo del dueño conserva la fórmula de siempre. */
export const huellaMedico = (id: string | null, nombre: string | null, especialidad: string | null): string[] =>
  !id ? [] : nombre === null ? [id] : [id, nombre, especialidad ?? ""];

/** Valor de un formulario → doctor_id. undefined = no se preguntó: queda `actual`. */
export async function doctorDe(query: Query, user: Pick<User, "clinicId">, valor: string | undefined, actual: string | null = null): Promise<string | null> {
  if (valor === undefined) return actual;
  if (!valor) return null;
  const [d] = await query<{ active: boolean }>("select active from doctors where id=$1 and clinic_id=$2", [valor, user.clinicId]);
  if (!d || (!d.active && valor !== actual)) throw new UserError("Ese médico no está en la lista o está inactivo.");
  return valor;
}

/** La cita de hoy del paciente: la última que ya empezó o, si ninguna, la próxima. `doctor_id` null = el titular. */
async function citaDeHoy(user: User, patientId: string, now: Date): Promise<{ doctor_id: string | null } | null> {
  const hoy = dateKey(now);
  const [cita] = await sql<{ doctor_id: string | null }>(
    `select doctor_id from appointments where clinic_id=$1 and patient_id=$2 and status = any($3) and starts_at >= $4 and starts_at < $5
     order by (starts_at <= $6::timestamptz) desc, case when starts_at <= $6::timestamptz then starts_at end desc, starts_at limit 1`,
    [user.clinicId, patientId, BUSY, caracasInstant(hoy, "00:00")!.toISOString(), caracasInstant(addDays(hoy, 1), "00:00")!.toISOString(), now.toISOString()],
  );
  return cita ?? null;
}

/** El médico de la cita de hoy del paciente, para proponerlo al escribir. */
export async function medicoDeHoy(user: User, patientId: string, now: Date = new Date()): Promise<string | null> {
  return (await citaDeHoy(user, patientId, now))?.doctor_id ?? null;
}

/**
 * A quién se propone atribuir un cobro (null = el titular): el de la cita de hoy, también si es del titular. Sin cita,
 * solo quien entra como Asistencial con una especialidad odontológica de la lista; un Admin o un asistente, nunca.
 */
export async function medicoDelCobro(user: User, patientId: string, now: Date = new Date()): Promise<string | null> {
  const cita = await citaDeHoy(user, patientId, now);
  if (cita) return cita.doctor_id;
  if (user.role !== "asistencial" || !user.doctorId) return null;
  const yo = (await medicos(user)).find((m) => m.id === user.doctorId);
  return yo && yo.especialidad !== "Otra" && SPECIALTIES.includes(yo.especialidad) ? yo.id : null;
}

export type Acceso = "admin" | "asistencial";
export type DoctorInput = {
  title?: string; name: string; specialty: string; other?: string; access?: string; confirma?: boolean;
  username?: string; email?: string; phone?: string | null; prefijo?: string;
};

function leer(input: DoctorInput) {
  const name = conTrato(input.title ?? "", input.name).slice(0, 120);
  if (name.length < 3) throw new UserError("Escriba el nombre y apellido del médico.");
  return { name, specialty: leerEspecialidad(input.specialty, input.other) };
}

function leerEspecialidad(elegida: string, otra?: string): string {
  if (!SPECIALTIES.includes(elegida)) throw new UserError("Elija la especialidad.");
  const specialty = elegida === "Otra" ? (otra ?? "").trim().slice(0, 60) : elegida;
  if (!specialty) throw new UserError("Escriba la especialidad.");
  return specialty;
}

export async function especialidadPropia(user: User): Promise<string> {
  const [yo] = await sql<{ specialty: string }>("select specialty from users where id=$1", [user.id]);
  return yo?.specialty ?? "";
}

/** Mi cuenta: el dueño y los Admin cambian su trato y nombre; la especialidad, solo el dueño (puede dejarla vacía). */
export function cambiarMiNombre(user: User, input: { title: string; name: string; specialty?: string; other?: string }) {
  requireAdmin(user);
  const name = conTrato(input.title, input.name).slice(0, 120);
  if (name.length < 3) throw new UserError("Escriba su nombre y apellido.");
  return transaction(async (query) => {
    const [yo] = await query<{ full_name: string; specialty: string }>("select full_name, specialty from users where id=$1 and clinic_id=$2 for update", [user.id, user.clinicId]);
    let specialty = yo.specialty;
    if (user.role === "odontologo" && input.specialty !== undefined) specialty = input.specialty ? leerEspecialidad(input.specialty, input.other) : "";
    if (name === yo.full_name && specialty === yo.specialty) return;
    await anotarNombre(query, user.clinicId, user.id, yo.full_name, yo.specialty);
    await query("update users set full_name=$2, specialty=$3 where id=$1", [user.id, name, specialty]);
    if (user.doctorId) {
      const [d] = await query<{ full_name: string; specialty: string }>("select full_name, specialty from doctors where id=$1 and clinic_id=$2 for update", [user.doctorId, user.clinicId]);
      await anotarNombre(query, user.clinicId, user.doctorId, d.full_name, d.specialty);
      await query("update doctors set full_name=$2 where id=$1", [user.doctorId, name]);
    }
    await audit(query, user, "nombre_cambiado", "user", user.id, `${yo.full_name} · ${yo.specialty} → ${name} · ${specialty}`);
  });
}

export const CONFIRMA_ADMIN = "Para dar Admin marque la confirmación: podrá ver los ingresos y administrar el consultorio.";

function leerAcceso(input: DoctorInput, anterior: Acceso | null): Acceso {
  if (input.access !== "admin" && input.access !== "asistencial") throw new UserError("Elija el rol: Admin o Asistencial.");
  if (input.access === "admin" && anterior !== "admin" && !input.confirma) throw new UserError(CONFIRMA_ADMIN);
  return input.access;
}

type CuentaNueva = { username: string; email: string; phone?: string | null };

/** Usuario, correo y móvil ya revisados. Sin usuario, el médico queda solo en la lista (ya no se ofrece al dar de alta). */
function leerCuenta(input: DoctorInput): CuentaNueva | null {
  if (!(input.username ?? "").trim()) return null;
  const username = usuarioValido(input.username!);
  if (!(input.email ?? "").trim()) throw new UserError("Escriba el correo del médico: allí le llega su clave para entrar.");
  return { username, email: normalizarCorreo(input.email!), phone: input.phone };
}

async function crearCuenta(query: Query, user: User, doctor: { id: string; name: string }, access: Acceso, cuenta: CuentaNueva) {
  const userId = await crearInvitado(query, user, { ...cuenta, name: doctor.name, role: access });
  await query("update doctors set user_id=$2 where id=$1", [doctor.id, userId]);
  return userId;
}

/** `aviso` dice por qué no salió la invitación (vacío si salió o no hacía falta). */
export async function addDoctor(user: User, input: DoctorInput): Promise<{ id: string; invitado: boolean; aviso: string }> {
  requireAdmin(user);
  const { name, specialty } = leer(input);
  const access = leerAcceso(input, null);
  const cuenta = leerCuenta(input);
  const { id, userId } = await transaction(async (query) => {
    const id = newId("med");
    await query("insert into doctors (id, clinic_id, full_name, specialty, access) values ($1,$2,$3,$4,$5)", [id, user.clinicId, name, specialty, access]);
    await audit(query, user, "medico_agregado", "doctor", id, `${name} · ${specialty} · ${access}`);
    return { id, userId: cuenta ? await crearCuenta(query, user, { id, name }, access, cuenta) : null };
  });
  const aviso = userId ? await enviarInvitacion(user, userId) : "";
  return { id, invitado: !!userId && !aviso, aviso };
}

type Fila = { id: string; full_name: string; specialty: string; active: boolean; access: Acceso; user_id: string | null; username: string | null; invite_email: string | null; invite_expires_at: Date | null; invite_sent_at: Date | null; ya_entro: boolean; temp_at: Date | null; phone: string | null; email: string | null };

async function fila(query: Query, user: User, id: string): Promise<Fila> {
  const [d] = await query<Fila>(
    `select d.id, d.full_name, d.specialty, d.active, d.access, d.user_id, u.username, u.invite_email, u.invite_expires_at, u.invite_sent_at, u.ya_entro
     from doctors d left join users u on u.id=d.user_id where d.id=$1 and d.clinic_id=$2 for update of d`,
    [id, user.clinicId],
  );
  if (!d) throw new UserError("Médico no encontrado.");
  return d;
}

/** Para un médico que ya está en la lista: darle usuario, o volver a mandar la invitación (corrigiendo correo y teléfono). */
export async function darAcceso(user: User, doctorId: string, input: { username?: string; email?: string; phone?: string; prefijo?: string }): Promise<string> {
  requireAdmin(user);
  const userId = await transaction(async (query) => {
    const d = await fila(query, user, doctorId);
    if (!d.active) throw new UserError("Ese médico está inactivo.");
    if (!d.user_id) {
      const campos: Record<string, string> = {};
      const cuenta = await leerCuentaNueva(query, input, campos);
      revisar(campos);
      return crearCuenta(query, user, { id: d.id, name: d.full_name }, d.access, cuenta);
    }
    if (!d.invite_expires_at || d.ya_entro) throw new UserError("Ya entró: su contraseña y su correo solo los cambia él.");
    await corregirContacto(query, user, d.user_id, { ...input, email: input.email ?? d.invite_email! });
    return d.user_id;
  });
  return enviarInvitacion(user, userId);
}

/** Datos y rol. Cambiar el rol cierra sus sesiones al instante. El dueño no está en esta lista: nadie lo toca. */
export function updateDoctor(user: User, id: string, input: DoctorInput) {
  requireAdmin(user);
  const { name, specialty } = leer(input);
  return transaction(async (query) => {
    const d = await fila(query, user, id);
    const access = leerAcceso(input, d.access);
    const haEntrado = !!d.user_id && (d.ya_entro || !d.invite_expires_at);
    // Una vez que entró, su nombre no lo cambia otro (un Admin cambia el suyo en «Mi cuenta»). El trato sí.
    if (haEntrado && separarTrato(name).nombre !== separarTrato(d.full_name).nombre) throw new UserError("Ya entró con su cuenta: su nombre no se cambia, porque lo que firmó lleva ese nombre.");
    if (name !== d.full_name || specialty !== d.specialty) await anotarNombre(query, user.clinicId, id, d.full_name, d.specialty);
    if (d.user_id && name !== d.full_name && !haEntrado) await anotarNombre(query, user.clinicId, d.user_id, d.full_name, "");
    await query("update doctors set full_name=$2, specialty=$3, access=$4 where id=$1", [id, name, specialty, access]);
    await audit(query, user, "medico_editado", "doctor", id, `${d.full_name} · ${d.specialty} → ${name} · ${specialty}`);
    if (d.user_id) {
      await query("update users set full_name=$2, role=$3 where id=$1 and role in ('admin','asistencial')", [d.user_id, name, access]);
      if (access !== d.access) await query("delete from sessions where user_id=$1", [d.user_id]);
    }
    if (access !== d.access) await audit(query, user, "rol_cambiado", "doctor", id, `${d.access} → ${access}`);
  });
}

/** Nunca se borra. Desactivarlo cierra su cuenta al instante. Devuelve cuántas citas por venir siguen a su nombre. */
export function setDoctorActive(user: User, id: string, active: boolean): Promise<number> {
  requireAdmin(user);
  return transaction(async (query) => {
    const d = await fila(query, user, id);
    await query("update doctors set active=$2 where id=$1", [id, active]);
    if (d.user_id) {
      await query("update users set active=$2 where id=$1 and role in ('admin','asistencial')", [d.user_id, active]);
      if (!active) for (const tabla of ["sessions", "webauthn_credentials", "email_codes"]) await query(`delete from ${tabla} where user_id=$1`, [d.user_id]);
    }
    await audit(query, user, active ? "medico_activado" : "medico_desactivado", "doctor", id);
    if (active) return 0;
    const [f] = await query<{ n: number }>(
      "select count(*)::int as n from appointments where clinic_id=$1 and doctor_id=$2 and status = any($3) and starts_at > now()",
      [user.clinicId, id, BUSY],
    );
    return f.n;
  });
}

export type EstadoAcceso = "Sin acceso" | "Invitación enviada" | "Venció" | "No se envió" | "Con clave temporal" | "Activo";

export function estadoAcceso(u: { invite_expires_at: Date | null; invite_sent_at: Date | null; temp_at?: Date | null }, now: Date = new Date()): EstadoAcceso {
  if (!u.invite_expires_at) return "Activo";
  const vigente = new Date(u.invite_expires_at) > now;
  if (u.temp_at) return vigente ? "Con clave temporal" : "Venció";
  return !u.invite_sent_at ? "No se envió" : vigente ? "Invitación enviada" : "Venció";
}
export type Cuenta = {
  rol: Acceso; userId: string; usuario: string; correo: string; telefono: string | null; estado: EstadoAcceso;
  /** Aún no ha entrado: se puede reenviar la invitación y corregir correo y teléfono. */
  porEntrar: boolean;
  /** Entró sin confirmar su correo. */
  sinConfirmar: boolean;
};

/** Lo que se ve en la lista de Usuarios. El correo solo mientras no haya entrado. */
export async function cuentas(user: User, now: Date = new Date()): Promise<Map<string, Cuenta>> {
  requireAdmin(user);
  const filas = await sql<Fila>(
    `select d.id, d.access, d.user_id, u.username, u.invite_email, u.invite_expires_at, u.invite_sent_at, u.ya_entro, u.temp_at, u.phone, u.email
     from doctors d left join users u on u.id=d.user_id where d.clinic_id=$1`,
    [user.clinicId],
  );
  return new Map(filas.map((d) => [d.id, {
    rol: d.access,
    userId: d.user_id ?? "",
    usuario: d.username ?? "",
    correo: d.invite_email ?? "",
    telefono: d.phone,
    estado: d.user_id ? estadoAcceso(d, now) : "Sin acceso",
    porEntrar: !!d.invite_expires_at && !d.ya_entro,
    sinConfirmar: !d.invite_expires_at && !d.email && !!d.invite_email,
  } satisfies Cuenta]));
}
