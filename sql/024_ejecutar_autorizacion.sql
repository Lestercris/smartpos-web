-- SmartPOS · 024 · El cajero ejecuta la devolución/anulación autorizada
-- Ejecutar después del 023.

alter table public.solicitudes drop constraint if exists solicitudes_estado_check;
alter table public.solicitudes add constraint solicitudes_estado_check
    check (estado in ('PENDIENTE', 'ATENDIDA', 'RECHAZADA', 'EJECUTADA'));

-- El cajero marca su solicitud como ejecutada (solo si estaba autorizada)
create or replace function public.marcar_solicitud_ejecutada(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_nombre text;
begin
    select nombre into v_nombre from public.perfiles where id = auth.uid();

    update public.solicitudes
       set estado = 'EJECUTADA',
           respuesta = coalesce(respuesta, 'Autorizado') || ' · Ejecutada por ' || coalesce(v_nombre, 'cajero'),
           updated_at = now()
     where id = p_id
       and creada_por = auth.uid()
       and estado = 'ATENDIDA';

    if not found then
        raise exception 'La solicitud no está autorizada o no es tuya';
    end if;
end;
$$;

grant execute on function public.marcar_solicitud_ejecutada(bigint) to authenticated;

select id, tipo, venta_id, estado, creada_por_nombre
from public.solicitudes
order by id desc
limit 5;
