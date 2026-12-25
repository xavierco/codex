-- Historia en papel: las hojas son archivos del paciente (mismo almacenamiento, permisos y respaldo) agrupados en un documento.
alter table attachments add column if not exists doc_id text;
alter table attachments add column if not exists page smallint;
alter table attachments add column if not exists doc_total smallint;
alter table attachments add column if not exists doc_date date;
-- Para saber si el chat se abre en un ingreso nuevo (y saludar otra vez).
alter table sessions add column if not exists created_at timestamptz not null default now();
create unique index if not exists attachments_hoja_uq on attachments (clinic_id, doc_id, page) where doc_id is not null;
