-- Listas accionables, Carpeta SENIAT y bóveda documental. Solo agrega; idempotente.

-- Los pagos no se modifican: la verificación contra el banco es un registro aparte (quién y cuándo).
create table if not exists payment_verifications (
  payment_id text primary key references payments(id),
  clinic_id text not null references clinics(id),
  verified_by text not null references users(id),
  verified_at timestamptz not null default now()
);
create index if not exists payment_verifications_clinic_idx on payment_verifications (clinic_id, verified_at);
create or replace trigger payment_verifications_frozen before update or delete on payment_verifications for each row execute function forbid_money_change();

-- Bóveda: el contenido sigue en la base (mismo respaldo cifrado, sin rutas públicas). Al borrar se elimina el contenido y queda la constancia.
alter table clinic_documents add column if not exists category text not null default 'otros';
alter table clinic_documents add column if not exists file_name text;
alter table clinic_documents add column if not exists deleted_at timestamptz;
alter table clinic_documents add column if not exists deleted_by text references users(id);

-- Adaptador de facturación fiscal: solo configuración. Citadent no emite facturas ni números de control.
create table if not exists fiscal_adapter_config (
  clinic_id text primary key references clinics(id),
  mode text not null default 'interno' check (mode in ('interno','imprenta_digital','software_homologado')),
  provider_name text not null default '',
  provider_rif text not null default '',
  authorization_ref text not null default '',
  updated_by text not null references users(id),
  updated_at timestamptz not null default now()
);
