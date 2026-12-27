import Link from "next/link";
import { removeLogoAction, setLogoNameAction, uploadLogoAction } from "@/app/actions";
import { addServiceAction, fiscalDataAction, removeServiceAction } from "@/app/money-actions";
import { hoursAction } from "@/app/reminder-actions";
import AccountSection from "@/components/AccountSection";
import Apariencia from "@/components/Apariencia";
import BranchSettings from "@/components/BranchSettings";
import ActionForm from "@/components/ActionForm";
import Buscable from "@/components/Buscable";
import Icon from "@/components/Icon";
import LogoField from "@/components/LogoField";
import VersionApp from "@/components/VersionApp";
import { fiscalData, listServices } from "@/lib/billing";
import { listBranches } from "@/lib/branches";
import { esAdmin } from "@/lib/permisos";
import { hasLogo } from "@/lib/logo";
import { formatUsd } from "@/lib/money";
import { getHours, WEEKDAYS } from "@/lib/schedule";
import { requirePermiso } from "@/lib/guardas";
import { temaDeClinica } from "@/lib/tema";

export default async function SettingsPage() {
  const user = await requirePermiso("/ajustes");
  if (!esAdmin(user)) {
    return (
      <div className="stack">
        <h1>Ajustes</h1>
        <AccountSection user={user} />
        <p className="muted">Los usuarios los administra el odontólogo.</p>
        <VersionApp />
      </div>
    );
  }
  const fiscal = await fiscalData(user);
  const services = await listServices(user);
  const hours = await getHours(user);
  const branches = await listBranches(user);
  const logo = await hasLogo(user.clinicId);
  const tema = await temaDeClinica(user.clinicId); // el guardado, aunque este equipo esté en oscuro
  const subirLogo = (
    <ActionForm action={uploadLogoAction} submit="Subir logo" resetOnOk>
      <LogoField />
      {/* Con logo ya puesto, la casilla está una sola vez, abajo; al cambiar la imagen se conserva lo guardado. */}
      {!logo.has
        ? <label className="check"><input type="checkbox" name="show_name" defaultChecked /> Mostrar también el nombre del consultorio junto al logo (desmárcalo si tu logo ya trae el nombre)</label>
        : logo.showName && <input type="hidden" name="show_name" value="on" />}
    </ActionForm>
  );
  return (
    <div className="stack">
      <h1>Ajustes</h1>
      {/* En el teléfono la barra ya tiene seis opciones: Usuarios se abre desde aquí. */}
      <Link className="card acceso-usuarios" href="/usuarios">
        <i><Icon name="userPlus" size={28} /></i>
        <span><strong>Usuarios</strong><br /><span className="muted small">Médicos y asistentes</span></span>
        <span className="button primary">Abrir ›</span>
      </Link>
      <Link className="card acceso-usuarios" href="/ajustes/whatsapp">
        <i><Icon name="phone" size={28} /></i>
        <span><strong>Conectar WhatsApp</strong><br /><span className="muted small">Vincula el número del consultorio con un código QR</span></span>
        <span className="button primary">Abrir ›</span>
      </Link>
      <section className="card stack" id="logo">
        <h2>Logo de tu consultorio</h2>
        <p className="muted">Se muestra en el menú de la computadora y arriba en el teléfono.</p>
        {!logo.has ? subirLogo : (
          <>
            <img className="logo-preview" src={`/api/clinica/logo?v=${logo.version}`} alt="Logo del consultorio" width={64} height={64} />
            <details>
              <summary>Cambiar o quitar el logo</summary>
              <div className="stack">
                {subirLogo}
                <ActionForm action={setLogoNameAction} submit="Guardar">
                  <label className="check"><input type="checkbox" name="show_name" defaultChecked={logo.showName} /> Mostrar también el nombre del consultorio junto al logo (desmárcalo si tu logo ya trae el nombre)</label>
                </ActionForm>
                <ActionForm action={removeLogoAction} submit="Quitar logo" className="inline" buttonClass="button danger" confirm="¿Quitar el logo del consultorio?" />
              </div>
            </details>
          </>
        )}
      </section>
      <section className="card stack" id="apariencia">
        <h2>Apariencia</h2>
        <p className="muted">El tema es de todo el consultorio; el modo oscuro (la luna), solo de este equipo. Lo impreso sale siempre igual.</p>
        <Apariencia actual={tema} />
      </section>
      <BranchSettings branches={branches} />
      <AccountSection user={user} />
      <section className="card stack">
        <h2>Importar y exportar pacientes</h2>
        <p className="muted">Trae su lista desde Excel o CSV, o descárguela.</p>
        <div className="actions">
          <Link className="button" href="/pacientes/importar">Importar</Link>
          <a className="button" href="/api/pacientes/exportar?formato=excel">Exportar Excel</a>
          <a className="button" href="/api/pacientes/exportar?formato=csv">Exportar CSV</a>
        </div>
      </section>
      <section className="card stack">
        <h2>Datos fiscales</h2>
        <p className="muted">Encabezan las relaciones que entrega al contador.</p>
        <ActionForm action={fiscalDataAction} submit="Guardar datos">
          <label>Nombre o razón social <input name="legal_name" defaultValue={fiscal.legal_name} placeholder={user.fullName} /></label>
          <label>RIF <input name="rif" defaultValue={fiscal.rif} placeholder="V-12345678-9" /></label>
          <label>Domicilio fiscal <input name="address" defaultValue={fiscal.address} /></label>
        </ActionForm>
      </section>
      <section className="card stack">
        <h2>Horario de atención</h2>
        <p className="muted">Sirve para proponer huecos libres al reprogramar. Los feriados nacionales se saltan solos.</p>
        <ActionForm action={hoursAction} submit="Guardar horario">
          <div className="actions" role="group" aria-label="Días de atención">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label className="check" key={d}><input type="checkbox" name="days" value={d} defaultChecked={hours.days.includes(d)} /> {WEEKDAYS[d]}</label>
            ))}
          </div>
          <div className="row">
            <label>Desde <input type="time" name="from" defaultValue={hours.from} required /></label>
            <label>Hasta <input type="time" name="to" defaultValue={hours.to} required /></label>
          </div>
          <div className="row">
            <label>Descanso desde <input type="time" name="break_from" defaultValue={hours.breakFrom} /></label>
            <label>Descanso hasta <input type="time" name="break_to" defaultValue={hours.breakTo} /></label>
          </div>
        </ActionForm>
      </section>
      <section className="card stack" id="precios">
        <h2>Lista de precios</h2>
        <p className="muted">Aparecen en esta lista al hacer un cobro.</p>
        <div className="actions">
          <Link className="button" href="/ajustes/precios/importar">Importar</Link>
          <a className="button" href="/api/precios/exportar?formato=excel">Exportar Excel</a>
          <a className="button" href="/api/precios/exportar?formato=csv">Exportar CSV</a>
        </div>
        <Buscable items={services.map((s) => ({
          id: s.id,
          texto: s.name,
          nodo: (
            <div className="precio">
              <span className="nombre">{s.name}</span>
              <span className="cifra">{formatUsd(s.price_usd_cents)}</span>
              <ActionForm action={removeServiceAction.bind(null, s.id)} submit="Quitar" className="inline" buttonClass="button ghost" />
            </div>
          ),
        }))} />
        <ActionForm action={addServiceAction} submit="Agregar a la lista" resetOnOk>
          <div className="row">
            <label>Tratamiento <input name="name" required /></label>
            <label className="narrow">USD <input name="price" inputMode="decimal" required /></label>
          </div>
        </ActionForm>
      </section>
      <VersionApp />
    </div>
  );
}
