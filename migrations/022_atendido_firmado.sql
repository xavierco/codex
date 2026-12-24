-- Nombre y especialidad del médico tal como estaban al firmar la evolución, cerrar el periodontograma o emitir el
-- cobro o la remisión: renombrarlo después no reescribe lo firmado. Vacío en lo anterior.
alter table visits add column if not exists doctor_name text;
alter table visits add column if not exists doctor_specialty text;
alter table charges add column if not exists doctor_name text;
alter table charges add column if not exists doctor_specialty text;
alter table perio_exams add column if not exists doctor_name text;
alter table perio_exams add column if not exists doctor_specialty text;
alter table referrals add column if not exists from_name text;
alter table referrals add column if not exists from_specialty text;
alter table referrals add column if not exists to_name text;
alter table referrals add column if not exists to_specialty text;

-- Médicos con acceso: rol Admin (como el dueño) o Asistencial (solo lo clínico). Entran primero con una clave
-- temporal de un solo uso enviada a su correo; el correo vale como confirmado cuando la usan.
alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check check (role in ('odontologo','asistente','admin','asistencial'));
alter table users add column if not exists invite_email text;
alter table users add column if not exists invite_expires_at timestamptz;
alter table users add column if not exists invite_sent_at timestamptz;
alter table doctors add column if not exists access text not null default 'asistencial' check (access in ('admin','asistencial'));
