-- Teléfono móvil del titular de la cuenta (formato internacional; NO es clinics.phone, el del consultorio) y el
-- consentimiento, con fecha y texto aceptado, para avisos de soporte por WhatsApp. Aditiva: se respalda con la cuenta.
alter table users add column if not exists phone text;
alter table users add column if not exists wa_soporte_at timestamptz;
alter table users add column if not exists wa_soporte_texto text;
