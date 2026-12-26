-- WhatsApp Web: encuestas nativas (Polls) y aviso de desconexión. Solo agrega; idempotente.
alter table wa_sessions add column if not exists use_polls boolean not null default true;
alter table wa_sessions add column if not exists disconnected_at timestamptz;
alter table wa_sessions add column if not exists disconnect_reason text;
alter table wa_sessions add column if not exists alert_email text;
alter table wa_sessions add column if not exists last_alert_sent_at timestamptz;

create table if not exists wa_polls (
  id text primary key,
  clinic_id text not null references clinics(id) on delete cascade,
  wa_message_id text not null,
  chat_jid text not null,
  phone_e164 text not null,
  kind text not null check (kind in ('reminder_confirm')),
  appointment_id text references appointments(id) on delete cascade,
  message_secret_b64 text not null,
  options_json jsonb not null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists wa_polls_message_uq on wa_polls (clinic_id, wa_message_id);
create index if not exists wa_polls_clinic_idx on wa_polls (clinic_id, created_at desc);

-- Permisos: cada rol por separado; si no existe (pruebas locales) no se rompe nada.
do $$ begin
  grant select, insert, update, delete on wa_polls to odonto_demo;
exception when undefined_object then null;
end $$;
do $$ begin
  grant select, insert, update, delete on wa_polls to odonto;
exception when undefined_object then null;
end $$;
