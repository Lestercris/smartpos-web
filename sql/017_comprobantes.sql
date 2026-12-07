-- SmartPOS · 017 · Tipo de comprobante y anulación automática
-- Ejecutar en Supabase → SQL Editor → New query → Run.

alter table public.ventas
    add column if not exists tipo_comprobante text not null default 'TICKET';

create or replace function public.registrar_comprobante(
    p_venta_id bigint,
    p_tipo text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.ventas
       set tipo_comprobante = coalesce(nullif(upper(p_tipo), ''), 'TICKET')
     where id = p_venta_id;
end;
$$;

grant execute on function public.registrar_comprobante(bigint, text) to anon, authenticated;

-- Anula una venta sin tocar el stock (se usa cuando ya se devolvió todo)
create or replace function public.marcar_venta_anulada(p_venta_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.ventas
       set estado = 'ANULADA'
     where id = p_venta_id;
end;
$$;

grant execute on function public.marcar_venta_anulada(bigint) to anon, authenticated;

-- Diagnóstico
select tipo_comprobante, count(*)
from public.ventas
group by tipo_comprobante;
