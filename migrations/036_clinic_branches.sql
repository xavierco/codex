-- Sedes (sucursales) del consultorio. Las citas anteriores quedan sin sede.
create table if not exists clinic_branches (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  name text not null,
  address text not null default '',
  phone text not null default '',
  is_default boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_clinic_branches_clinic on clinic_branches (clinic_id, is_active, sort_order);

alter table appointments add column if not exists branch_id text references clinic_branches(id) on delete set null;
create index if not exists idx_appointments_clinic_branch_starts on appointments (clinic_id, branch_id, starts_at);

-- Permisos: cada rol por separado, para que la falta de uno no impida los del otro.
do $$ begin
  grant select, insert, update, delete on clinic_branches to odonto_demo;
exception when undefined_object then null;
end $$;
do $$ begin
  grant select, insert, update, delete on clinic_branches to odonto;
exception when undefined_object then null;
end $$;
