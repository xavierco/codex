-- Logo del consultorio: una imagen por clínica. Operativo: no se respalda (se vuelve a subir tras restaurar).
create table if not exists clinic_logos (
  clinic_id text primary key,
  mime text not null check (mime in ('image/png','image/jpeg','image/webp')),
  data bytea not null,
  bytes integer not null,
  updated_at timestamptz not null default now()
);
