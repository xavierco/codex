-- Horario de atención para proponer huecos libres.
alter table clinics add column if not exists hours jsonb;

-- Cada vez que alguien abrió WhatsApp con un mensaje preparado sobre una cita.
create table if not exists reminders (
  id text primary key,
  clinic_id text not null references clinics(id),
  appointment_id text not null references appointments(id),
  kind text not null check (kind in ('24h','2h','reprogramar','nueva_fecha')),
  sent_by text not null references users(id),
  sent_at timestamptz not null default now()
);
create index if not exists reminders_appointment_idx on reminders (clinic_id, appointment_id);
