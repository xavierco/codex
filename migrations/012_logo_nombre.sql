-- Mostrar u ocultar el nombre del consultorio junto al logo (por defecto, sí).
alter table clinic_logos add column if not exists show_name boolean not null default true;
