-- WhatsApp Web: respuesta de cortesía («con mucho gusto») a un agradecimiento, por la misma cola de salida.
-- Solo amplía los tipos admitidos; las filas existentes no cambian. Idempotente.
alter table wa_outbound drop constraint if exists wa_outbound_kind_check;
alter table wa_outbound add constraint wa_outbound_kind_check check (kind in ('r24','r2','cancel','ack_confirm','ack_cancel','ask_cancel','ack_thanks'));
