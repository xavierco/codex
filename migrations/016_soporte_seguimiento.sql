-- En qué va una solicitud (lo marca soporte), desde cuándo espera a soporte y los avisos fuera de la app.
alter table support_tickets add column if not exists etapa text check (etapa in ('en_revision','causa','probando','lista'));
alter table support_tickets add column if not exists etapa_at timestamptz;
alter table support_tickets add column if not exists turno_at timestamptz not null default now();
alter table support_tickets add column if not exists pausa_at timestamptz; -- se agotaron los recordatorios sin respuesta
-- null = mensaje de la conversación; 0 = novedad que marca soporte (no es una contestación que esperar).
alter table support_messages add column if not exists aviso smallint;
-- Qué aviso por fuera tiene pendiente este mensaje ('respuesta' o 'falta_info'); null = ninguno.
alter table support_messages add column if not exists avisar text check (avisar in ('respuesta','falta_info'));

-- Cada aviso se toma una sola vez (aunque se reinicie la app o haya varias instancias). Sin direcciones ni teléfonos.
create table if not exists support_avisos (
  message_id text not null references support_messages(id) on delete cascade,
  paso smallint not null,
  ticket_id text not null,
  canal text not null default 'omitido', -- 'correo', 'WhatsApp', 'ninguno' u 'omitido' (vencido junto a otro posterior)
  ok boolean not null default false,
  at timestamptz not null default now(),
  primary key (message_id, paso)
);
