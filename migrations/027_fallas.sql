-- Registro de fallas: solo datos técnicos de formas cerradas. Nunca mensajes, datos escritos ni nombres. Se borra a los 90 días.
create table if not exists fallas (
  clinic_id text not null default '', -- vacío = de toda la instalación (tareas de fondo)
  user_id text not null default '',
  tipo text not null check (tipo in ('pantalla','servidor','version','tasa','correo','soporte','respaldo','base')),
  ruta text not null default '',      -- patrón de la pantalla, sin parámetros ni ids
  codigo text not null,
  version text not null,
  primera timestamptz not null default now(),
  ultima timestamptz not null default now(),
  veces int not null default 1,
  primary key (clinic_id, user_id, tipo, ruta, codigo, version)
);
create index if not exists fallas_ultima_idx on fallas (ultima);
-- Las solicitudes que abre el autodiagnóstico: qué falla es, para no abrir otra igual.
alter table support_tickets add column if not exists falla text;
-- Una sola fila para comprobar que la base acepta escrituras y guarda archivos.
create table if not exists latido (id int primary key, at timestamptz not null, dato bytea not null);
