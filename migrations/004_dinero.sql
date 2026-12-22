-- Montos en céntimos (enteros). Los Bs y los USD de cada operación se guardan tal como se calcularon ese día.
alter table clinics add column if not exists legal_name text;

create table if not exists fx_rates (
  clinic_id text not null references clinics(id),
  rate_date date not null,
  rate numeric(18,8) not null check (rate > 0),
  source text not null check (source in ('bcv','manual')),
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  primary key (clinic_id, rate_date)
);

create table if not exists services (
  id text primary key,
  clinic_id text not null references clinics(id),
  name text not null,
  price_usd_cents bigint not null check (price_usd_cents >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists charges (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  on_date date not null,
  items jsonb not null,
  rate numeric(18,8) not null,
  total_usd_cents bigint not null check (total_usd_cents > 0),
  total_bs_cents bigint not null check (total_bs_cents > 0),
  bill_name text not null,
  bill_id text not null default '',
  bill_address text not null default '',
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists charges_date_idx on charges (clinic_id, on_date);
create index if not exists charges_patient_idx on charges (clinic_id, patient_id);

create table if not exists payments (
  id text primary key,
  clinic_id text not null references clinics(id),
  charge_id text not null references charges(id),
  on_date date not null,
  method text not null,
  currency text not null check (currency in ('USD','VES')),
  amount_cents bigint not null check (amount_cents > 0),
  rate numeric(18,8) not null,
  usd_cents bigint not null,
  bs_cents bigint not null,
  reference text not null default '',
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists payments_charge_idx on payments (clinic_id, charge_id);
create index if not exists payments_date_idx on payments (clinic_id, on_date);

-- Número y control que asignó el medio autorizado. Si se anota mal, se agrega otro: vale el último.
create table if not exists invoices (
  seq bigserial,
  id text primary key,
  clinic_id text not null references clinics(id),
  charge_id text not null references charges(id),
  kind text not null check (kind in ('factura','nota_credito')),
  number text not null,
  control_number text not null default '',
  issued_on date not null,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists invoices_charge_idx on invoices (clinic_id, charge_id);

create table if not exists expenses (
  id text primary key,
  clinic_id text not null references clinics(id),
  on_date date not null,
  supplier_name text not null,
  supplier_rif text not null default '',
  doc_type text not null check (doc_type in ('factura','nota_debito','nota_credito','recibo')),
  doc_number text not null default '',
  control_number text not null default '',
  category text not null default '',
  currency text not null check (currency in ('USD','VES')),
  amount_cents bigint not null check (amount_cents > 0),
  rate numeric(18,8),
  bs_cents bigint not null,
  support_mime text,
  support bytea,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);
create index if not exists expenses_date_idx on expenses (clinic_id, on_date);

-- Anular es agregar un registro: el original queda como estaba.
create table if not exists voids (
  id text primary key,
  clinic_id text not null references clinics(id),
  kind text not null check (kind in ('charge','payment','expense')),
  target_id text not null,
  reason text not null,
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  unique (kind, target_id)
);

create table if not exists clinic_documents (
  id text primary key,
  clinic_id text not null references clinics(id),
  title text not null,
  expires_on date,
  mime text,
  content bytea,
  archived boolean not null default false,
  created_by text not null references users(id),
  created_at timestamptz not null default now()
);

create table if not exists obligations (
  id text primary key,
  clinic_id text not null references clinics(id),
  title text not null,
  notes text not null default '',
  due_on date not null,
  repeats text not null check (repeats in ('no','mensual','trimestral','semestral','anual')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists obligation_completions (
  id text primary key,
  clinic_id text not null references clinics(id),
  obligation_id text not null references obligations(id),
  due_on date not null,
  done_by text not null references users(id),
  done_at timestamptz not null default now()
);

create or replace function forbid_money_change() returns trigger language plpgsql as $$
begin
  raise exception 'Los registros de dinero no se modifican ni se borran: anúlelos';
end $$;

create or replace trigger charges_frozen before update or delete on charges for each row execute function forbid_money_change();
create or replace trigger payments_frozen before update or delete on payments for each row execute function forbid_money_change();
create or replace trigger invoices_frozen before update or delete on invoices for each row execute function forbid_money_change();
create or replace trigger expenses_frozen before update or delete on expenses for each row execute function forbid_money_change();
create or replace trigger voids_frozen before update or delete on voids for each row execute function forbid_money_change();
