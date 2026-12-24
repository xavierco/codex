-- Ayuda pública de ingreso (sin sesión): solo contadores para los límites. Sin texto de las consultas ni IP en claro.
-- Operativo: no se respalda.
create table if not exists public_help_uses (
  id bigserial primary key,
  visitor text not null,
  ip_hash text not null,
  ai boolean not null,
  at timestamptz not null default now()
);
create index if not exists public_help_uses_at_idx on public_help_uses (at);

-- Secreto de esta instalación: firma la cookie y es la sal del hash de la IP.
create table if not exists public_help_secret (
  id int primary key check (id = 1),
  secret text not null
);
