-- Anular una carga de «Historia en papel» (p. ej. puesta en otro paciente): no se borra, queda registrado quién,
-- cuándo y por qué. La anulación tampoco se puede cambiar.
create table if not exists paper_voids (
  clinic_id text not null references clinics(id),
  doc_id text not null,
  patient_id text not null references patients(id),
  reason text not null,
  voided_by text not null references users(id),
  voided_at timestamptz not null default now(),
  primary key (clinic_id, doc_id)
);
create or replace trigger paper_voids_frozen before update or delete on paper_voids for each row execute function forbid_change();
