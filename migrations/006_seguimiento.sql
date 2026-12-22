-- Invitaciones a control abiertas en WhatsApp: evitan insistirle al mismo paciente.
create table if not exists follow_ups (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  sent_by text not null references users(id),
  sent_at timestamptz not null default now()
);
create index if not exists follow_ups_patient_idx on follow_ups (clinic_id, patient_id);

create table if not exists missed_calls (
  id text primary key,
  clinic_id text not null references clinics(id),
  phone text not null,
  name text not null default '',
  patient_id text references patients(id),
  note text not null default '',
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  resolved_by text references users(id),
  resolved_at timestamptz
);
create index if not exists missed_calls_open_idx on missed_calls (clinic_id) where resolved_at is null;
