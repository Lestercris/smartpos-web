-- SmartPOS · 022 · Permisos para la tabla turnos (caja)
-- Ejecutar después del 021. Sin esto, abrir/cerrar caja falla en silencio.

alter table public.turnos enable row level security;

drop policy if exists turnos_auth on public.turnos;
create policy turnos_auth on public.turnos
    for all to authenticated
    using (true)
    with check (true);

grant select, insert, update, delete on public.turnos to authenticated;
grant usage, select on all sequences in schema public to authenticated;

select id, usuario, estado, monto_inicial, fecha_apertura
from public.turnos
order by id desc
limit 5;
