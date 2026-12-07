-- SmartPOS · 015 · Devoluciones: productos no devolvibles y total corregido
-- Ejecutar en Supabase → SQL Editor → New query → Run.

-- 1) Permite marcar productos que no aceptan devolución (perecederos, etc.)
alter table public.productos
    add column if not exists permite_devolucion boolean not null default true;

-- 2) Dinero devuelto acumulado por venta
alter table public.ventas
    add column if not exists total_devuelto numeric(12,2) not null default 0;

-- 3) Al devolver, el total de la venta se corrige (queda el neto)
create or replace function public.registrar_devolucion_monto(
    p_venta_id bigint,
    p_monto numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.ventas
       set total_devuelto = coalesce(total_devuelto, 0) + coalesce(p_monto, 0),
           total = greatest(0, total - coalesce(p_monto, 0))
     where id = p_venta_id;
end;
$$;

grant execute on function public.registrar_devolucion_monto(bigint, numeric) to anon, authenticated;

-- Diagnóstico
select count(*) as productos_sin_devolucion
from public.productos
where permite_devolucion = false;
