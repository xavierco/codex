-- Contraseña temporal que un administrador entrega a una persona desde «Usuarios».
alter table users add column if not exists temp_by text;
alter table users add column if not exists temp_at timestamptz;
alter table users add column if not exists temp_visto boolean not null default false;
-- Ya creó alguna vez su contraseña: su correo y su teléfono no los corrige otra persona.
alter table users add column if not exists ya_entro boolean not null default false;
