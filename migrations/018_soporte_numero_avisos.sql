-- Número visible de la solicitud: AAAAMMDD-N (fecha de Caracas; un solo contador para toda la instalación).
create table if not exists support_numeros (dia text primary key, ultimo int not null);
alter table support_tickets add column if not exists numero text;
with o as (
  select id, to_char(created_at at time zone 'America/Caracas', 'YYYYMMDD') as dia,
         row_number() over (partition by to_char(created_at at time zone 'America/Caracas', 'YYYYMMDD') order by created_at, id) as n
  from support_tickets where numero is null
)
update support_tickets t set numero = o.dia || '-' || o.n from o where t.id = o.id;
insert into support_numeros (dia, ultimo)
  select split_part(numero, '-', 1), max(split_part(numero, '-', 2)::int) from support_tickets where numero is not null group by 1
  on conflict (dia) do update set ultimo = greatest(support_numeros.ultimo, excluded.ultimo);
create unique index if not exists support_tickets_numero_uq on support_tickets (numero);
-- En la base, para que ningún camino deje una solicitud sin número. La fila del contador se toma: es atómico.
create or replace function support_numerar() returns trigger language plpgsql as $$
declare d text := to_char(new.created_at at time zone 'America/Caracas', 'YYYYMMDD'); n int;
begin
  if new.numero is null then
    insert into support_numeros as c (dia, ultimo) values (d, 1) on conflict (dia) do update set ultimo = c.ultimo + 1 returning c.ultimo into n;
    new.numero := d || '-' || n;
  end if;
  return new;
end $$;
drop trigger if exists support_tickets_numerar on support_tickets;
create trigger support_tickets_numerar before insert on support_tickets for each row execute function support_numerar();

-- Código al correo actual, para cambiarlo sin la contraseña.
alter table email_codes drop constraint if exists email_codes_purpose_check;
alter table email_codes add constraint email_codes_purpose_check check (purpose in ('confirmar','restablecer','cambio'));

-- Reintento de un envío fallido y espera del resultado de WhatsApp.
alter table support_avisos add column if not exists tipo text not null default 'respuesta';
alter table support_avisos add column if not exists intentos smallint not null default 1;
alter table support_avisos add column if not exists pendiente_hasta timestamptz; -- cuándo reintentar o dejar de esperar
alter table support_avisos add column if not exists wamid text;

-- A destiempo: hasta dónde leyó soporte, cuándo añadió datos el cliente y si se le preguntó si se cierra.
alter table support_tickets add column if not exists leido_at timestamptz;
alter table support_tickets add column if not exists novedad_at timestamptz;
alter table support_tickets add column if not exists cierre_preguntado_at timestamptz;
