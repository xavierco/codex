-- Médicos del consultorio además del dueño: una lista, no usuarios. doctor_id vacío (null) en una cita, evolución,
-- cobro, remisión o revisión es el dueño: así lo anterior queda a su nombre sin reescribir nada.
create table if not exists doctors (
  id text primary key,
  clinic_id text not null references clinics(id),
  full_name text not null,
  specialty text not null default '',
  active boolean not null default true,
  user_id text references users(id), -- para darle usuario más adelante; hoy siempre vacío
  created_at timestamptz not null default now()
);

alter table appointments add column if not exists doctor_id text references doctors(id);
alter table visits add column if not exists doctor_id text references doctors(id);
alter table charges add column if not exists doctor_id text references doctors(id);
alter table perio_exams add column if not exists doctor_id text references doctors(id);

-- El estado (pendiente, agendada, atendida) sale de la cita enlazada.
create table if not exists referrals (
  id text primary key,
  clinic_id text not null references clinics(id),
  patient_id text not null references patients(id),
  from_doctor_id text references doctors(id),
  to_doctor_id text references doctors(id),
  reason text not null,
  appointment_id text references appointments(id),
  created_by text not null references users(id),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  check (from_doctor_id is distinct from to_doctor_id)
);
create index if not exists referrals_patient_idx on referrals (clinic_id, patient_id);
