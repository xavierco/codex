-- WhatsApp Web (Baileys) multi-consultorio: una sesión aislada por clinic_id. Idempotente.
-- Ninguna credencial de sesión vive en la base (están en wa-worker/sessions/<clinic_id>/). El QR tampoco: es efímero.
create table if not exists wa_sessions (
  clinic_id text primary key references clinics(id) on delete cascade,
  state text not null default 'disconnected' check (state in ('disconnected','qr','connected','paused','error')),
  phone text check (phone is null or phone ~ '^[0-9]{8,15}$'), -- número vinculado, solo dígitos
  last_connected_at timestamptz,
  enabled boolean not null default false,   -- «Automatización activa»
  dry_run boolean not null default true,    -- modo prueba: simula y registra, no transmite
  max_per_hour integer not null default 25 check (max_per_hour between 1 and 200),
  max_per_day integer not null default 120 check (max_per_day between 1 and 1000),
  window_start_hour smallint not null default 8 check (window_start_hour between 0 and 23),  -- hora de Caracas (UTC-4)
  window_end_hour smallint not null default 20 check (window_end_hour between 1 and 24),
  last_error text check (last_error is null or (length(last_error) <= 120 and last_error ~ '^[a-z0-9_:. -]+$')), -- código corto, nunca detalle sensible
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (window_start_hour < window_end_hour)
);

-- Transporte de cada envío: 'cloud' (Meta, lo de siempre) o 'baileys'. Las filas existentes quedan en 'cloud'.
alter table wa_outbound add column if not exists transport text not null default 'cloud';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'wa_outbound_transport_check') then
    alter table wa_outbound add constraint wa_outbound_transport_check check (transport in ('cloud','baileys'));
  end if;
end $$;
create index if not exists wa_outbound_transport_idx on wa_outbound (transport, clinic_id, status, next_attempt_at);

-- Bitácora de envíos del puente (reales y simulados) por consultorio. Sin teléfono ni texto: solo ids y resultado.
create table if not exists wa_dispatch_log (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  outbound_id text references wa_outbound(id) on delete set null,
  mode text not null check (mode in ('dry_run','live')),
  outcome text not null check (outcome in ('simulated','sent','failed')),
  created_at timestamptz not null default now()
);
create index if not exists wa_dispatch_log_clinic_idx on wa_dispatch_log (clinic_id, created_at);
