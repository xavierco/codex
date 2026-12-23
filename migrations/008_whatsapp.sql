-- WhatsApp: recordatorios salientes, eventos entrantes (webhook) y bajas. Sin texto libre de mensajes.
create table if not exists wa_outbound (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  appointment_id text references appointments(id) on delete set null,
  patient_id text references patients(id) on delete set null,
  kind text not null check (kind in ('r24','r2','cancel')),
  to_phone text not null check (to_phone ~ '^[0-9]+$'),
  appt_starts_at timestamptz not null,
  template text not null,
  status text not null default 'queued' check (status in ('queued','sending','sent','delivered','read','failed','skipped')),
  wamid text unique,
  error_code text,
  error_title text,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (appointment_id, kind, appt_starts_at)
);
create index if not exists wa_outbound_status_idx on wa_outbound (status, next_attempt_at);
create index if not exists wa_outbound_phone_idx on wa_outbound (to_phone);

create table if not exists wa_inbound (
  id text primary key,
  event_key text not null unique,
  from_phone text,
  context_wamid text,
  intent text,
  outbound_id text references wa_outbound(id) on delete set null,
  appointment_id text references appointments(id) on delete set null,
  action text,
  needs_review boolean not null default false,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists wa_inbound_from_idx on wa_inbound (from_phone);

create table if not exists wa_optout (
  phone text primary key,
  source text not null,
  created_at timestamptz not null default now()
);
