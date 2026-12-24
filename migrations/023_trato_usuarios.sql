-- Trato y nombre: el dueño y los Admin pueden cambiarlos. Lo firmado o emitido muestra el nombre de entonces.
alter table users add column if not exists specialty text not null default '';
-- Cada fila: cómo se llamaba la persona (users.id o doctors.id) hasta «until».
create table if not exists name_history (
  seq bigserial primary key,
  clinic_id text not null references clinics(id),
  person_id text not null,
  full_name text not null,
  specialty text not null default '',
  until timestamptz not null default now()
);
create index if not exists name_history_idx on name_history (person_id, until);

-- Contraseña inicial puesta por otro (asistentes sin correo): se cambia en el primer ingreso. Las que ya existen, no.
alter table users add column if not exists must_change boolean not null default false;

-- Historia en papel admite Excel: se guarda con su nombre y solo se descarga.
alter table attachments add column if not exists file_name text;
