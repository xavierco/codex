create table if not exists clinics (
  id text primary key,
  name text not null,
  rif text,
  address text,
  phone text,
  created_at timestamptz not null default now()
);

create table if not exists users (
  id text primary key,
  clinic_id text not null references clinics(id),
  full_name text not null,
  username text not null unique,
  password_hash text not null,
  role text not null check (role in ('odontologo','asistente')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users(id),
  expires_at timestamptz not null
);

create table if not exists patients (
  id text primary key,
  clinic_id text not null references clinics(id),
  full_name text not null,
  id_type text,
  id_number text,
  birth_date date,
  sex text,
  phone text,
  email text,
  address text,
  guardian_name text,
  guardian_phone text,
  antecedents text[] not null default '{}',
  allergies text not null default '',
  medications text not null default '',
  antecedent_notes text not null default '',
  provisional boolean not null default false,
  whatsapp_opt_in boolean,
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists patients_name_idx on patients (clinic_id, full_name);
create unique index if not exists patients_id_uq on patients (clinic_id, id_type, id_number) where id_number is not null;

create table if not exists appointments (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '',
  status text not null default 'Pendiente',
  cancel_reason text,
  rescheduled_from text references appointments(id),
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists appointments_time_idx on appointments (clinic_id, starts_at);

-- Historia clínica: solo se agrega. Las correcciones van como adendas (Código de Deontología, art. 61).
create table if not exists visits (
  seq bigserial,
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  appointment_id text references appointments(id),
  author_id text not null references users(id),
  reason text not null,
  findings text not null default '',
  diagnosis text not null default '',
  treatment text not null default '',
  indications text not null default '',
  next_step text not null default '',
  created_at timestamptz not null,
  prev_hash text not null,
  hash text not null
);
create index if not exists visits_patient_idx on visits (clinic_id, patient_id, seq);

create table if not exists visit_addenda (
  seq bigserial,
  id text primary key,
  clinic_id text not null references clinics(id),
  visit_id text not null references visits(id),
  author_id text not null references users(id),
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists tooth_records (
  seq bigserial,
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  tooth integer not null,
  surface text check (surface in ('O','M','D','V','L')),
  condition text not null,
  note text not null default '',
  author_id text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists tooth_patient_idx on tooth_records (clinic_id, patient_id, seq);

-- El contenido vive en la base para que un solo respaldo lo incluya todo.
create table if not exists attachments (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  kind text not null check (kind in ('radiografia','foto','documento')),
  title text not null,
  mime text not null,
  size_bytes integer not null,
  sha256 text not null,
  content bytea not null,
  from_patient boolean not null default false,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists attachments_patient_idx on attachments (clinic_id, patient_id);

create table if not exists consents (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  title text not null,
  body text not null,
  signer_name text not null,
  signer_id_number text not null,
  relationship text not null,
  signature_png text not null,
  hash text not null,
  created_by text not null references users(id),
  signed_at timestamptz not null default now()
);

create table if not exists audit_log (
  seq bigserial primary key,
  clinic_id text not null references clinics(id),
  user_id text not null references users(id),
  action text not null,
  entity text not null,
  entity_id text not null,
  detail text not null default '',
  at timestamptz not null default now()
);

create or replace function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception 'El registro clínico no se modifica ni se borra: agregue una adenda';
end $$;

create or replace trigger visits_frozen before update or delete on visits for each row execute function forbid_change();
create or replace trigger addenda_frozen before update or delete on visit_addenda for each row execute function forbid_change();
create or replace trigger tooth_frozen before update or delete on tooth_records for each row execute function forbid_change();
create or replace trigger consents_frozen before update or delete on consents for each row execute function forbid_change();
create or replace trigger audit_frozen before update or delete on audit_log for each row execute function forbid_change();
