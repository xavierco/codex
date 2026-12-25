import Link from "next/link";
import {
  accesoMedicoAction, addAssistantAction, addDoctorAction, assistantActiveAction, doctorActiveAction,
  editAssistantAction, inviteAssistantAction, updateDoctorAction,
} from "@/app/actions";
import ClaveTemporal from "@/components/ClaveTemporal";
import { EmailField, PhoneField } from "@/components/ContactFields";
import PersonaFields, { UsuarioField } from "@/components/PersonaFields";
import ActionForm from "@/components/ActionForm";
import TratoSelect from "@/components/TratoSelect";
import { listUsers } from "@/lib/accounts";
import { cuentas, estadoAcceso, medicos, SPECIALTIES, type Acceso, type Medico } from "@/lib/doctors";
import { requirePermiso } from "@/lib/guardas";
import { correoActivo } from "@/lib/mail";
import { partesMovil } from "@/lib/contacto";
import { ROL_NOMBRE } from "@/lib/permisos";
import { separarTrato } from "@/lib/trato";

const VE: Record<Acceso | "asistente", string> = {
  admin: "Lo mismo que el dueño: ingresos, Caja, gastos, Reportes, Papeleo, usuarios y ajustes.",
  asistencial: "Solo lo clínico: agenda, pacientes, historia, odontograma, periodontograma, archivos, consentimientos y remisiones. No ve montos.",
  asistente: "Agenda, pacientes y Caja. No ve la historia clínica, archivos, firmas, Reportes ni Papeleo. Puede subir historia en papel, sin verla después.",
};
type Tipo = keyof typeof VE;
const TIPO: Record<Tipo, string> = { admin: "Médico admin", asistencial: "Médico asistencial", asistente: "Asistente" };
const FILTROS = [["", "Todos"], ["medicos", "Médicos"], ["asistentes", "Asistentes"]];
const SIN_ENVIO = "La clave anterior deja de servir. Si el correo estaba mal escrito, corríjalo aquí.";

function NombreFields({ actual = "" }: { actual?: string }) {
  const escrito = separarTrato(actual);
  return (
    <div className="row">
      <TratoSelect actual={escrito.trato} />
      <label>Nombre y apellido <input name="name" defaultValue={escrito.nombre} required autoComplete="off" /></label>
    </div>
  );
}

function DoctorFields({ doctor }: { doctor?: Medico }) {
  const conocida = !doctor || SPECIALTIES.includes(doctor.especialidad);
  return (
    <>
      <NombreFields actual={doctor?.nombre} />
      <div className="row">
        <label>Especialidad
          <select name="specialty" defaultValue={conocida ? doctor?.especialidad : "Otra"}>
            {SPECIALTIES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label>Si es «Otra», cuál <input name="other" defaultValue={conocida ? "" : doctor?.especialidad} maxLength={60} /></label>
      </div>
    </>
  );
}

const Confirma = () => (
  <label className="check"><input type="checkbox" name="confirma" /> <span>Confirmo que, como Admin, podrá ver los ingresos y administrar el consultorio.</span></label>
);

/** Correo y teléfono de una cuenta que escribe el administrador. Sin teléfono guardado, completarlo es opcional. */
function ContactoFields({ correo = "", telefono }: { correo?: string; telefono?: string | null }) {
  const movil = telefono ? partesMovil(telefono) : undefined;
  return (
    <>
      <EmailField etiqueta="Correo" propio={false} valor={correo} />
      <PhoneField etiqueta="Teléfono móvil" propio={false} {...movil} required={!!telefono} />
    </>
  );
}

/** «Agregar persona»: primero se elige qué es. */
function Alta({ tipo }: { tipo: Tipo | null }) {
  if (!tipo) {
    return (
      <>
        <h2>¿A quién va a agregar?</h2>
        {(Object.keys(TIPO) as Tipo[]).map((t) => (
          <Link className="card" href={`/usuarios?agregar=${t}`} key={t}>
            <strong>{TIPO[t]}</strong><span className="muted">{VE[t]}</span>
          </Link>
        ))}
      </>
    );
  }
  const medico = tipo !== "asistente";
  return (
    <section className="card stack">
      <h2>Agregar: {TIPO[tipo]}</h2>
      <p className="muted">{VE[tipo]} <Link href="/usuarios?agregar">Cambiar</Link></p>
      <p className="muted small">
        {correoActivo()
          ? "Todos los datos son obligatorios. Le llega al correo una clave temporal para su primer ingreso, donde crea su contraseña."
          : "Todos los datos son obligatorios. El envío de correos no está configurado: después de guardar, use «Dar contraseña temporal»."}
      </p>
      <ActionForm key={tipo} action={medico ? addDoctorAction : addAssistantAction} submit={medico ? "Agregar médico" : "Agregar asistente"} resetOnOk>
        {medico && <input type="hidden" name="access" value={tipo} />}
        <PersonaFields medico={medico} />
        {tipo === "admin" && <Confirma />}
      </ActionForm>
    </section>
  );
}

function Cabecera({ nombre, detalle, estado }: { nombre: string; detalle: string; estado: string }) {
  return (
    <p>
      <strong>{nombre}</strong><br />
      <span className="muted">{detalle}</span><br />
      <span className="muted small">{estado}</span>
    </p>
  );
}

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ ver?: string; agregar?: string }> }) {
  const user = await requirePermiso("/usuarios");
  const { ver = "", agregar } = await searchParams;

  if (agregar !== undefined) {
    return (
      <div className="stack">
        <h1>Agregar persona</h1>
        <p><Link href="/usuarios">‹ Volver a la lista</Link></p>
        <Alta tipo={Object.hasOwn(TIPO, agregar) ? (agregar as Tipo) : null} />
      </div>
    );
  }

  const usuarios = await listUsers(user);
  const [dueno, ...doctores] = await medicos(user);
  const acceso = await cuentas(user);
  const titular = usuarios.find((u) => u.role === "odontologo")!;
  const asistentes = usuarios.filter((u) => u.role === "asistente");
  return (
    <div className="stack">
      <h1>Usuarios</h1>
      <Link className="button primary" href="/usuarios?agregar">Agregar persona</Link>
      <nav className="tabs" aria-label="Filtro">
        {FILTROS.map(([clave, texto]) => (
          <Link key={clave} href={clave ? `/usuarios?ver=${clave}` : "/usuarios"} className={ver === clave ? "active" : ""}>{texto}</Link>
        ))}
      </nav>

      {ver !== "asistentes" && (
        <>
          <div className="card">
            <Cabecera nombre={dueno.nombre} detalle={[dueno.especialidad, "Odontólogo · dueño"].filter(Boolean).join(" · ")} estado={`${titular.username} · Activo`} />
            {user.id === titular.id && <Link href="/ajustes#cuenta">Editar en «Mi cuenta»</Link>}
          </div>
          {doctores.map((d) => {
            const c = acceso.get(d.id)!;
            const estado = d.activo ? c.estado : "Desactivado";
            const haEntrado = c.usuario && !c.porEntrar;
            return (
              <div className="card" key={d.id}>
                <Cabecera nombre={d.nombre} detalle={`${d.especialidad} · ${ROL_NOMBRE[c.rol]}`}
                  estado={c.usuario ? `${c.usuario} · ${estado}${c.sinConfirmar ? " · correo sin confirmar" : ""}` : estado} />
                <details>
                  <summary>Editar o cambiar rol</summary>
                  <ActionForm action={updateDoctorAction.bind(null, d.id)} submit="Guardar cambios">
                    {haEntrado && <p className="muted small">Ya entró con su cuenta: de su nombre solo se puede cambiar el trato.</p>}
                    <DoctorFields doctor={d} />
                    <label>Rol
                      <select name="access" defaultValue={c.rol}>
                        <option value="asistencial">{ROL_NOMBRE.asistencial}: solo lo clínico</option>
                        <option value="admin">{ROL_NOMBRE.admin}: ve y administra todo</option>
                      </select>
                    </label>
                    {c.rol !== "admin" && <Confirma />}
                  </ActionForm>
                </details>
                {d.activo && !c.usuario && (
                  <details>
                    <summary>Darle usuario</summary>
                    <ActionForm action={accesoMedicoAction.bind(null, d.id)} submit="Enviar invitación">
                      <p className="muted small">Le llega al correo una clave temporal para su primer ingreso.</p>
                      <UsuarioField />
                      <EmailField etiqueta="Correo" propio={false} />
                      <PhoneField etiqueta="Teléfono móvil" propio={false} />
                    </ActionForm>
                  </details>
                )}
                {d.activo && c.porEntrar && (
                  <details open={c.estado === "No se envió" || c.estado === "Venció"}>
                    <summary>Reenviar invitación</summary>
                    <ActionForm action={accesoMedicoAction.bind(null, d.id)} submit="Reenviar">
                      <p className="muted small">{SIN_ENVIO}</p>
                      <ContactoFields correo={c.correo} telefono={c.telefono} />
                    </ActionForm>
                  </details>
                )}
                {d.activo && c.usuario && c.userId !== user.id && <ClaveTemporal id={c.userId} nombre={d.nombre} />}
                <div className="actions">
                  <ActionForm action={doctorActiveAction.bind(null, d.id, !d.activo)} submit={d.activo ? "Desactivar" : "Reactivar"} className="inline"
                    buttonClass={d.activo ? "button danger" : "button"} confirm={d.activo ? `¿Desactivar a ${d.nombre}?` : undefined} />
                </div>
              </div>
            );
          })}
        </>
      )}

      {ver !== "medicos" && asistentes.map((u) => {
        const estado = u.active ? estadoAcceso(u) : "Desactivado";
        return (
          <div className="card" key={u.id}>
            <Cabecera nombre={u.full_name} detalle={ROL_NOMBRE.asistente}
              estado={`${u.username} · ${estado}${u.active && u.must_change ? " · cambiará su contraseña al entrar" : ""}${u.invite_email && !u.invite_expires_at ? " · correo sin confirmar" : ""}`} />
            <details>
              <summary>Editar</summary>
              <ActionForm action={editAssistantAction.bind(null, u.id)} submit="Guardar cambios">
                <NombreFields actual={u.full_name} />
              </ActionForm>
            </details>
            {u.active && u.invite_expires_at && !u.ya_entro && (
              <details open={estado === "No se envió" || estado === "Venció"}>
                <summary>Reenviar invitación</summary>
                <ActionForm action={inviteAssistantAction.bind(null, u.id)} submit="Reenviar">
                  <p className="muted small">{SIN_ENVIO}</p>
                  <ContactoFields correo={u.invite_email ?? ""} telefono={u.phone} />
                </ActionForm>
              </details>
            )}
            {u.active && u.id !== user.id && <ClaveTemporal id={u.id} nombre={u.full_name} />}
            <div className="actions">
              <ActionForm action={assistantActiveAction.bind(null, u.id, !u.active)} submit={u.active ? "Desactivar" : "Reactivar"} className="inline"
                buttonClass={u.active ? "button danger" : "button"} confirm={u.active ? `¿Desactivar a ${u.full_name}?` : undefined} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
