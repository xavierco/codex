alter table users add column webauthn_user_id text unique;

create table if not exists webauthn_credentials (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  public_key bytea not null,
  sign_count bigint not null default 0,
  transports text[],
  backed_up boolean not null default false,
  device_type text,
  rp_id text not null,
  name text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists webauthn_credentials_user_idx on webauthn_credentials (user_id);

create table if not exists webauthn_challenges (
  id text primary key,
  challenge text not null,
  purpose text not null check (purpose in ('registro','ingreso')),
  user_id text references users(id) on delete cascade,
  expires_at timestamptz not null
);
