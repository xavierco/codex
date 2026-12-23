-- WhatsApp: respuestas que necesitan una persona. Idempotente.
-- clinic_id se rellena solo cuando la respuesta está asociada a una cita (clinic de la cita).
-- Las filas sin cita tienen clinic_id null y no aparecen en ninguna lista de revisión.
alter table wa_inbound add column if not exists reviewed_at timestamptz;
alter table wa_inbound add column if not exists clinic_id text references clinics(id) on delete cascade;
create index if not exists wa_inbound_review_idx on wa_inbound (clinic_id, received_at) where needs_review and reviewed_at is null;
