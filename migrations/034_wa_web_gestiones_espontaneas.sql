-- WhatsApp Web, Fase 5.1: gestiones espontáneas de cita (0 % IA). Solo amplía los tipos admitidos; idempotente.
-- ack_query: ficha «¿cuándo es mi cita?» (responde 1/2/3). gestion_info: sin citas, no registrado o pasa a recepción.
alter table wa_outbound drop constraint if exists wa_outbound_kind_check;
alter table wa_outbound add constraint wa_outbound_kind_check check (kind in
  ('r24','r2','cancel','ack_confirm','ack_cancel','ask_cancel','ack_thanks','ack_reschedule_offer','ack_reschedule_done','ack_reschedule_keep',
   'booking_slots','booking_ask_name','booking_ask_doc','booking_ask_consent','booking_confirmed','booking_canceled',
   'waitlist_joined','waitlist_offer','waitlist_taken','ack_query','gestion_info'));

-- Los roles son del servidor, no de la base: el dueño solo se cambia dentro de la base del demo.
do $$ begin
  if current_database() = 'odonto_demo' and exists (select 1 from pg_roles where rolname = 'odonto_demo') then
    alter table wa_outbound owner to odonto_demo;
    grant select, insert, update, delete on wa_outbound to odonto_demo;
  end if;
end $$;
