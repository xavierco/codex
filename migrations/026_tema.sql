-- Tema visual del consultorio. Vacío = White (el diseño de siempre). La versión anterior ignora la columna.
alter table clinics add column if not exists theme text check (theme in ('celeste', 'mosaico', 'vivo', 'esmeralda', 'menta', 'black'));
