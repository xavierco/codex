-- Cobros y pagos sin duplicados ante reintentos, y lista de espera al cancelar desde el panel. Solo agrega; idempotente.
create table if not exists money_ops (
  clinic_id text not null references clinics(id) on delete cascade,
  op_key text not null,
  kind text not null,      -- 'cobro' o 'pago:<cobro>'
  result_id text not null,
  created_at timestamptz not null default now(),
  primary key (clinic_id, op_key)
);

alter table appointments add column if not exists waitlist_pending boolean not null default false;
create index if not exists appointments_waitlist_pending_idx on appointments (clinic_id) where waitlist_pending;
