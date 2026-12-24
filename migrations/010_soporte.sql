-- Ayuda / soporte: conversaciones con la guía y tickets para el equipo. Operativo: no se respalda.
create table if not exists support_chats (
  id text primary key,
  clinic_id text not null,
  user_id text not null,
  created_at timestamptz not null default now()
);

create table if not exists support_messages (
  id text primary key,
  chat_id text not null references support_chats(id) on delete cascade,
  role text not null check (role in ('usuario','ayuda')),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists support_messages_chat_idx on support_messages (chat_id, created_at);

create table if not exists support_tickets (
  id text primary key,
  chat_id text references support_chats(id) on delete set null,
  clinic_id text not null,
  user_id text not null,
  category text not null check (category in ('uso','error','whatsapp','agenda','facturacion','otro')),
  summary text not null,
  status text not null default 'abierto' check (status in ('abierto','en_curso','resuelto')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists support_tickets_status_idx on support_tickets (status, created_at);
