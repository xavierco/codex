-- Respuestas de una persona dentro del chat de soporte: rol nuevo, a qué solicitud pertenecen y si ya se leyeron.
alter table support_messages drop constraint if exists support_messages_role_check;
alter table support_messages add constraint support_messages_role_check check (role in ('usuario','ayuda','equipo'));
alter table support_messages add column if not exists ticket_id text;
alter table support_messages add column if not exists read_at timestamptz;
-- «espera_cliente»: soporte preguntó algo. en_curso = respondida, a la espera de que el cliente confirme.
alter table support_tickets drop constraint if exists support_tickets_status_check;
alter table support_tickets add constraint support_tickets_status_check check (status in ('abierto','espera_cliente','en_curso','resuelto'));
-- En las preguntas para completar una solicitud: por qué se iba a escalar.
alter table support_messages add column if not exists recogida text;
