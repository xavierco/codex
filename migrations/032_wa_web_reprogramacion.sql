-- WhatsApp Web, Fase 3: reprogramación con horarios reales (0 % IA). Solo agrega; idempotente.
-- Oferta activa por (consultorio, teléfono). Sin texto de mensajes: solo la cita y los horarios propuestos.
create table if not exists wa_reschedule_offers (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  appointment_id text not null references appointments(id) on delete cascade,
  appt_starts_at timestamptz not null,           -- hora de la cita al ofrecer: si cambió, la oferta ya no vale
  slots jsonb not null,                          -- [{idx, starts_at, ends_at}]
  chosen jsonb,                                  -- la opción elegida
  context text not null default 'initial' check (context in ('initial','date','date_full','taken')),
  requested_date date,
  simulated boolean not null default false,      -- creada en modo prueba
  status text not null default 'open' check (status in ('open','completed','kept','expired','superseded')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists wa_reschedule_offers_open_uq on wa_reschedule_offers (clinic_id, phone) where status = 'open';
create index if not exists wa_reschedule_offers_appt_idx on wa_reschedule_offers (clinic_id, appointment_id);

alter table wa_outbound drop constraint if exists wa_outbound_kind_check;
alter table wa_outbound add constraint wa_outbound_kind_check check (kind in
  ('r24','r2','cancel','ack_confirm','ack_cancel','ask_cancel','ack_thanks','ack_reschedule_offer','ack_reschedule_done','ack_reschedule_keep'));
