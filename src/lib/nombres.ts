// Nombres de antes: lo firmado o emitido no cambia cuando alguien cambia su nombre.
import type { Query } from "./db";

/** SQL: cómo se llamaba `persona` (users.id) en `fecha`; sin cambios desde entonces, `actual`. */
export const nombreDeEntonces = (persona: string, actual: string, fecha: string) =>
  `coalesce((select h.full_name from name_history h where h.person_id=${persona} and h.until > ${fecha} order by h.until, h.seq limit 1), ${actual})`;

/** Se llama ANTES de cambiar el nombre o la especialidad, con lo que había. */
export const anotarNombre = (query: Query, clinicId: string, personId: string, fullName: string, specialty: string) =>
  query("insert into name_history (clinic_id, person_id, full_name, specialty) values ($1,$2,$3,$4)", [clinicId, personId, fullName, specialty]);
