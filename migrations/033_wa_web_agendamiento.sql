-- WhatsApp Web, Fase 4: agendamiento entrante y lista de espera (0 % IA). Solo agrega; idempotente.
-- Sin texto de mensajes: solo datos ya interpretados (nombre, documento, fechas y horarios).
create table if not exists wa_booking_sessions (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  patient_id text references patients(id) on delete cascade,
  step text not null check (step in ('need_name','need_doc','need_consent','choose_slot','completed','canceled','expired')),
  draft_name text,
  draft_doc text,                                  -- «V-12345678»; se borra al cerrar la sesión
  requested_date date,
  slots jsonb not null default '[]'::jsonb,        -- [{idx, starts_at, ends_at}]
  waitlist_offered_date date,
  misses integer not null default 0,               -- respuestas no entendidas al pedir datos (anti-bucle)
  simulated boolean not null default false,        -- creada en modo prueba
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wa_booking_sessions_phone_idx on wa_booking_sessions (clinic_id, phone);
create unique index if not exists wa_booking_sessions_open_uq on wa_booking_sessions (clinic_id, phone)
  where step in ('need_name','need_doc','need_consent','choose_slot');

create table if not exists wa_waitlist (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  patient_id text references patients(id) on delete cascade,  -- null solo en modo prueba (paciente no creado)
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  desired_date date not null,
  status text not null default 'waiting' check (status in ('waiting','offered','booked','expired','canceled')),
  offered_starts_at timestamptz,
  offered_ends_at timestamptz,
  offer_expires_at timestamptz,
  simulated boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wa_waitlist_queue_idx on wa_waitlist (clinic_id, desired_date, status, created_at);
create index if not exists wa_waitlist_phone_idx on wa_waitlist (clinic_id, phone);

-- Variables de los mensajes de agendamiento (no tienen cita asociada).
alter table wa_outbound add column if not exists payload jsonb;

alter table wa_outbound drop constraint if exists wa_outbound_kind_check;
alter table wa_outbound add constraint wa_outbound_kind_check check (kind in
  ('r24','r2','cancel','ack_confirm','ack_cancel','ask_cancel','ack_thanks','ack_reschedule_offer','ack_reschedule_done','ack_reschedule_keep',
   'booking_slots','booking_ask_name','booking_ask_doc','booking_ask_consent','booking_confirmed','booking_canceled',
   'waitlist_joined','waitlist_offer','waitlist_taken'));

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'odonto_demo') then
    alter table wa_booking_sessions owner to odonto_demo;
    alter table wa_waitlist owner to odonto_demo;
    grant select, insert, update, delete on wa_booking_sessions, wa_waitlist to odonto_demo;
  end if;
end $$;
