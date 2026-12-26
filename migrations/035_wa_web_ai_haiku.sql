-- WhatsApp Web, Fase 5.2: asistente IA (Claude Haiku) opcional por consultorio. Apagado por defecto. Idempotente.
alter table wa_sessions add column if not exists ai_enabled boolean not null default false;
alter table wa_sessions add column if not exists ai_knowledge_base text not null default '';
alter table wa_sessions add column if not exists ai_daily_limit integer not null default 300;

-- Memoria corta de la conversación (el worker la borra pasadas 24 h y con la BAJA).
create table if not exists wa_ai_messages (
  id bigserial primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists wa_ai_messages_chat_idx on wa_ai_messages (clinic_id, phone, created_at desc);

-- Consumo por consultorio y día de Caracas: límite diario y control de costos.
create table if not exists wa_ai_usage (
  clinic_id text not null references clinics(id) on delete cascade,
  day date not null,
  turns integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  primary key (clinic_id, day)
);

alter table wa_outbound drop constraint if exists wa_outbound_kind_check;
alter table wa_outbound add constraint wa_outbound_kind_check check (kind in
  ('r24','r2','cancel','ack_confirm','ack_cancel','ask_cancel','ack_thanks','ack_reschedule_offer','ack_reschedule_done','ack_reschedule_keep',
   'booking_slots','booking_ask_name','booking_ask_doc','booking_ask_consent','booking_confirmed','booking_canceled',
   'waitlist_joined','waitlist_offer','waitlist_taken','ack_query','gestion_info','ai_reply'));

-- Permisos: cada rol por separado, para que la falta de uno no impida los del otro.
do $$ begin
  grant select, insert, update, delete on wa_ai_messages, wa_ai_usage to odonto_demo;
  grant usage, select on sequence wa_ai_messages_id_seq to odonto_demo;
exception when undefined_object then null;
end $$;
do $$ begin
  grant select, insert, update, delete on wa_ai_messages, wa_ai_usage to odonto;
  grant usage, select on sequence wa_ai_messages_id_seq to odonto;
exception when undefined_object then null;
end $$;
