-- Deja constancia de cuándo el paciente aceptó una etapa: desde entonces su contenido no se cambia. Idempotente.
alter table budget_stages add column if not exists accepted_at timestamptz;
update budget_stages set accepted_at = now() where accepted_at is null and status in ('aceptada','en_curso','completada');
