/**
 * Quién usa cada página, acción y API. Es el único lugar: los guardas (guardas.ts y los require* de abajo) leen de aquí
 * y tests/permisos.test.ts falla si algo de la aplicación no figura.
 * Perfiles: dueño («odontologo»), médico Admin, médico Asistencial y asistente.
 * publico: sin sesión · equipo: todos · clinico: dueño y médicos · caja: dueño, Admin y asistente ·
 * dueno: dueño y Admin · firma: máquina con secreto propio.
 */
import { type Role, type User, UserError } from "./core";

export type Quien = "publico" | "equipo" | "clinico" | "caja" | "dueno" | "firma";

const PERFILES: Record<Quien, Role[]> = {
  publico: [], firma: [],
  equipo: ["odontologo", "admin", "asistencial", "asistente"],
  clinico: ["odontologo", "admin", "asistencial"],
  caja: ["odontologo", "admin", "asistente"],
  dueno: ["odontologo", "admin"],
};

export const ROL_NOMBRE: Record<Role, string> = { odontologo: "Odontólogo", admin: "Admin", asistencial: "Asistencial", asistente: "Asistente" };

type ConRol = { role: Role };
export const esAdmin = (u: ConRol) => PERFILES.dueno.includes(u.role);
export const esClinico = (u: ConRol) => PERFILES.clinico.includes(u.role);
export const veMontos = (u: ConRol) => PERFILES.caja.includes(u.role);

function exigir(permitido: boolean) {
  if (!permitido) throw new UserError("Solo el odontólogo puede hacer esto.");
}
/** Lo que protege a las funciones de src/lib, además del guarda de cada pantalla. */
export const requireAdmin = (u: User) => exigir(esAdmin(u));
export const requireClinico = (u: User) => exigir(esClinico(u));
export const requireCaja = (u: User) => exigir(veMontos(u));

export const PERMISOS = {
  // Páginas
  "/condiciones": "publico",
  "/eliminar-datos": "publico",
  "/ingresar": "publico",
  "/inicio": "publico",
  "/privacidad": "publico",
  "/recuperar": "publico",
  "/": "equipo",
  "/ajustes": "equipo",
  "/caja": "caja",
  "/caja/cobrar": "caja",
  "/caja/cobros/[id]": "caja",
  "/caja/arqueo": "dueno",
  "/pacientes/[id]/presupuestos": "caja",
  "/pacientes/[id]/presupuestos/[plan]": "caja",
  "/caja/gastos": "dueno",
  "/citas/[id]": "equipo",
  "/citas/nueva": "equipo",
  "/manana": "equipo",
  "/pacientes": "equipo",
  "/pacientes/nuevo": "equipo",
  "/pacientes/importar": "dueno",
  "/ajustes/precios/importar": "dueno",
  "/ajustes/whatsapp": "dueno",
  "/pacientes/[id]": "equipo",
  "/pacientes/[id]/editar": "equipo",
  "/pacientes/[id]/archivos": "clinico",
  "/pacientes/[id]/consentimientos": "clinico",
  "/pacientes/[id]/evolucion": "clinico",
  "/pacientes/[id]/odontograma": "clinico",
  "/pacientes/[id]/papel": "clinico",
  "/pacientes/[id]/papel/[doc]": "clinico",
  "/pacientes/[id]/periodontograma": "clinico",
  "/pacientes/[id]/periodontograma/[exam]": "clinico",
  "/papeleo": "dueno",
  "/papeleo/relacion": "dueno",
  "/papeleo/seniat": "dueno",
  "/papeleo/boveda": "dueno",
  "/papeleo/fiscal": "dueno",
  "/pendientes": "equipo",
  "/remisiones": "equipo",
  "/usuarios": "dueno",
  "/reportes": "dueno",
  "/reportes/cierre": "dueno",
  "/seguimiento": "equipo",

  // Partes de una pantalla que no todos ven
  "ver:totales-caja": "dueno",
  "ver:pagos-por-verificar": "dueno",

  // Acciones: ingreso y cuenta
  loginAction: "publico",
  activarAction: "publico",
  setupAction: "publico",
  logoutAction: "publico",
  recoverAction: "publico",
  requestResetAction: "publico",
  resetByEmailAction: "publico",
  forgetDeviceAction: "publico",
  passkeyLoginOptionsAction: "publico",
  passkeyLoginAction: "publico",
  passkeyRegisterOptionsAction: "equipo",
  passkeyRegisterAction: "equipo",
  passkeyRemoveAction: "equipo",
  contactAction: "equipo",
  emailRequestAction: "equipo",
  emailCurrentCodeAction: "equipo",
  emailConfirmAction: "equipo",
  postponeEmailAction: "equipo",
  avisoTemporalAction: "equipo",
  changePasswordAction: "equipo",
  recoveryCodeAction: "dueno",
  miNombreAction: "dueno",

  // Acciones: agenda y pacientes
  createPatientAction: "equipo",
  updatePatientAction: "equipo",
  createAppointmentAction: "equipo",
  rescheduleAction: "equipo",
  statusAction: "equipo",
  markReviewedAction: "equipo",
  markSentAction: "equipo",
  allowWhatsappAction: "equipo",
  markFollowUpAction: "equipo",
  stopMessagesAction: "equipo",
  addCallAction: "equipo",
  resolveCallAction: "equipo",
  previewImportAction: "dueno",
  commitImportAction: "dueno",
  leerPreciosAction: "dueno",
  guardarPreciosAction: "dueno",

  // Acciones: clínica
  saveProfileAction: "clinico",
  visitAction: "clinico",
  addendumAction: "clinico",
  toothAction: "clinico",
  uploadAction: "clinico",
  paperPageAction: "clinico",
  subirPapelAction: "equipo",
  anularPapelAction: "clinico",
  consentAction: "clinico",
  abrirPerioAction: "clinico",
  guardarPerioAction: "clinico",
  cerrarPerioAction: "clinico",
  descartarPerioAction: "clinico",
  notaPerioAction: "clinico",
  preferenciasPerioAction: "clinico",
  referralAction: "clinico",
  cancelReferralAction: "clinico",

  // Acciones: caja
  saveRateAction: "caja",
  fetchRateAction: "caja",
  tasaDelDiaAction: "caja",
  createChargeAction: "caja",
  addPaymentAction: "caja",
  invoiceAction: "caja",
  voidAction: "dueno",
  addExpenseAction: "dueno",
  cerrarCajaAction: "dueno",

  // Acciones: presupuestos
  createBudgetAction: "caja",
  addBudgetItemAction: "caja",
  removeBudgetItemAction: "caja",
  assignBudgetItemAction: "caja",
  addStageAction: "caja",
  updateStageAction: "caja",
  moveStageAction: "caja",
  archiveBudgetAction: "caja",

  // Acciones: ajustes y papeleo
  addAssistantAction: "dueno",
  darTemporalAction: "dueno",
  assistantActiveAction: "dueno",
  editAssistantAction: "dueno",
  inviteAssistantAction: "dueno",
  addDoctorAction: "dueno",
  updateDoctorAction: "dueno",
  doctorActiveAction: "dueno",
  accesoMedicoAction: "dueno",
  addServiceAction: "dueno",
  removeServiceAction: "dueno",
  fiscalDataAction: "dueno",
  hoursAction: "dueno",
  addBranchAction: "dueno",
  updateBranchAction: "dueno",
  defaultBranchAction: "dueno",
  branchActiveAction: "dueno",
  uploadLogoAction: "dueno",
  removeLogoAction: "dueno",
  setLogoNameAction: "dueno",
  setTemaAction: "dueno",
  modoAction: "publico",
  addObligationAction: "dueno",
  suggestedAction: "dueno",
  completeObligationAction: "dueno",
  removeObligationAction: "dueno",
  addDocumentAction: "dueno",
  archiveDocumentAction: "dueno",
  deleteDocumentAction: "dueno",
  guardarFiscalAction: "dueno",
  verificarPagoAction: "dueno",
  waConnectAction: "dueno",
  waRegenerateAction: "dueno",
  waDisconnectAction: "dueno",
  waToggleAction: "dueno",
  waAiAction: "dueno",
  waOptionsAction: "dueno",

  // API
  "GET /api/version": "publico",
  "POST /api/soporte/publico": "publico",
  "GET /api/internal/whatsapp/tick": "publico", // solo responde 405
  "POST /api/internal/whatsapp/tick": "firma",
  "GET /api/whatsapp/webhook": "firma",
  "POST /api/whatsapp/webhook": "firma",
  "GET /api/agenda/disponibilidad": "equipo",
  "GET /api/clinica/logo": "equipo",
  "GET /api/clinic/branches": "equipo",
  "GET /api/caja/arqueo": "dueno",
  "POST /api/caja/arqueo": "dueno",
  "POST /api/clinic/branches": "dueno",
  "PATCH /api/clinic/branches/[id]": "dueno",
  "DELETE /api/clinic/branches/[id]": "dueno",
  "POST /api/soporte/mensaje": "equipo",
  "POST /api/soporte/diagnostico": "equipo",
  "POST /api/soporte/falla": "equipo",
  "GET /api/soporte/publico": "publico",
  "GET /api/soporte/respuestas": "equipo",
  "POST /api/soporte/respuestas": "equipo",
  "GET /api/archivos/[id]": "clinico",
  "GET /api/documentos/[id]": "dueno",
  "GET /api/gastos/[id]": "dueno",
  "GET /api/pacientes/exportar": "dueno",
  "GET /api/pacientes/plantilla": "dueno",
  "GET /api/precios/exportar": "dueno",
  "GET /api/relacion": "dueno",
  "GET /api/seniat/paquete": "dueno",
  "GET /api/reportes": "dueno",
} as const satisfies Record<string, Quien>;

export type Clave = keyof typeof PERMISOS;

export function puede(user: ConRol, clave: Clave): boolean {
  const quien: Quien = PERMISOS[clave];
  return quien === "publico" || PERFILES[quien].includes(user.role);
}
