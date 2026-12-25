-- Correo por cuenta para recuperar usuario y contraseña. users.email guarda SOLO correos ya confirmados.
alter table users add column if not exists email text;
create unique index if not exists users_email_uq on users (lower(email)) where email is not null;

-- Un código vivo por cuenta y propósito (pedir otro reemplaza el anterior). Solo su huella. No se respalda.
create table if not exists email_codes (
  user_id text not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('confirmar','restablecer')),
  email text not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  primary key (user_id, purpose)
);

-- Contadores de los límites (huellas, sin correos ni IP en claro). No se respalda.
create table if not exists email_hits (
  id bigserial primary key,
  kind text not null,
  key_hash text not null,
  at timestamptz not null default now()
);
create index if not exists email_hits_idx on email_hits (kind, key_hash);
