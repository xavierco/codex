-- Presupuestos por etapas, pago mixto y arqueo de caja. Solo agrega; idempotente. Los datos anteriores no cambian.
create table if not exists budgets (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  title text not null,
  archived boolean not null default false,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists budgets_patient_idx on budgets (clinic_id, patient_id);

create table if not exists budget_stages (
  id text primary key,
  clinic_id text not null references clinics(id),
  budget_id text not null references budgets(id) on delete cascade,
  name text not null,
  position integer not null,
  status text not null default 'pendiente' check (status in ('pendiente','aceptada','en_curso','completada','cancelada')),
  created_at timestamptz not null default now()
);
create index if not exists budget_stages_budget_idx on budget_stages (clinic_id, budget_id);

create table if not exists budget_items (
  id text primary key,
  clinic_id text not null references clinics(id),
  budget_id text not null references budgets(id) on delete cascade,
  stage_id text references budget_stages(id) on delete set null,
  name text not null,
  usd_cents bigint not null check (usd_cents > 0),
  position integer not null,
  created_at timestamptz not null default now()
);
create index if not exists budget_items_budget_idx on budget_items (clinic_id, budget_id);

-- Pago mixto: cada tramo es un pago; group_id une los de una misma operación. Los pagos anteriores quedan sin grupo ni sede.
alter table payments add column if not exists group_id text;
alter table payments add column if not exists branch_id text references clinic_branches(id);

create table if not exists cash_closings (
  id text primary key,
  clinic_id text not null references clinics(id),
  on_date date not null,
  branch_id text references clinic_branches(id),
  branch_name text not null default '',
  lines jsonb not null,
  notes text not null default '',
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists cash_closings_date_idx on cash_closings (clinic_id, on_date);
-- Un cierre no se corrige: se guarda otro y queda el historial.
create or replace trigger cash_closings_frozen before update or delete on cash_closings for each row execute function forbid_money_change();
