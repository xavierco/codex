-- Se guarda la clave derivada, no la contraseña del respaldo.
create table if not exists backup_config (
  clinic_id text primary key references clinics(id),
  folder text not null,
  salt_hex text not null,
  key_hex text not null,
  last_success_at timestamptz,
  last_file text,
  last_bytes bigint,
  last_error text,
  audit_mark bigint not null default 0
);
