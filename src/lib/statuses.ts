// Sin dependencias de servidor: también lo usan los componentes del navegador.
export const STATUSES = ["Pendiente", "Confirmada", "En camino", "En sala", "Atendida", "No asistió", "Cancelada", "Reprogramada"] as const;
export type Status = (typeof STATUSES)[number];

/** Estados que ocupan el horario. */
export const BUSY: Status[] = ["Pendiente", "Confirmada", "En camino", "En sala", "Atendida"];

export const TRANSITIONS: Record<Status, Status[]> = {
  Pendiente: ["Confirmada", "En camino", "En sala", "No asistió", "Cancelada"],
  Confirmada: ["En camino", "En sala", "No asistió", "Cancelada", "Pendiente"],
  "En camino": ["Confirmada", "Pendiente", "En sala", "Atendida", "No asistió", "Cancelada"],
  "En sala": ["Atendida", "Confirmada"],
  Atendida: [],
  "No asistió": ["En sala"],
  Cancelada: [],
  Reprogramada: [],
};

export const RESCHEDULABLE: Status[] = ["Pendiente", "Confirmada", "No asistió", "Cancelada"];
