-- Periodontograma. Un borrador por paciente; al cerrar queda congelado, firmado y con huella (como los consentimientos).
-- Las correcciones van como notas aclaratorias. data: mapa JSON «diente.cara.sitio.campo» (ver src/lib/perio.ts).
create table if not exists perio_exams (
  seq bigserial,
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  author_id text not null references users(id),
  data text not null default '{}',
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text references users(id),
  hash text,
  check ((closed_at is null) = (closed_by is null) and (closed_at is null) = (hash is null))
);
create index if not exists perio_exams_patient_idx on perio_exams (clinic_id, patient_id, seq);
create unique index if not exists perio_exams_borrador_uq on perio_exams (clinic_id, patient_id) where closed_at is null;

create table if not exists perio_addenda (
  seq bigserial,
  id text primary key,
  clinic_id text not null references clinics(id),
  exam_id text not null references perio_exams(id),
  author_id text not null references users(id),
  body text not null,
  created_at timestamptz not null default now()
);

-- Preferencias del consultorio: solo cambian cómo se ve y se recorre, nunca los datos.
alter table clinics add column if not exists perio_prefs text not null default '{}';

-- Lo cerrado y sus notas no se modifican ni se borran, como el resto de la historia.
create or replace trigger perio_frozen before update or delete on perio_exams for each row when (old.closed_at is not null) execute function forbid_change();
create or replace trigger perio_addenda_frozen before update or delete on perio_addenda for each row execute function forbid_change();
