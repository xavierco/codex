-- WhatsApp Web sin IA: elegir o cambiar de sede dentro de la conversación. Solo agrega; idempotente.
alter table wa_booking_sessions add column if not exists picked jsonb;          -- horario elegido y sedes listadas, mientras se pregunta la sede
alter table wa_booking_sessions add column if not exists appointment_id text references appointments(id) on delete cascade; -- cita a la que se le cambia la sede

alter table wa_booking_sessions drop constraint if exists wa_booking_sessions_step_check;
alter table wa_booking_sessions add constraint wa_booking_sessions_step_check check (step in
  ('need_name','need_doc','need_consent','choose_slot','choose_branch','completed','canceled','expired'));
drop index if exists wa_booking_sessions_open_uq;
create unique index wa_booking_sessions_open_uq on wa_booking_sessions (clinic_id, phone)
  where step in ('need_name','need_doc','need_consent','choose_slot','choose_branch');

alter table wa_outbound drop constraint if exists wa_outbound_kind_check;
alter table wa_outbound add constraint wa_outbound_kind_check check (kind in
  ('r24','r2','cancel','ack_confirm','ack_cancel','ask_cancel','ack_thanks','ack_reschedule_offer','ack_reschedule_done','ack_reschedule_keep',
   'booking_slots','booking_ask_name','booking_ask_doc','booking_ask_consent','booking_ask_branch','booking_confirmed','booking_canceled',
   'waitlist_joined','waitlist_offer','waitlist_taken','ack_query','gestion_info','ai_reply'));
