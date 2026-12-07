-- SmartPOS · 032 · Etiqueta "A RETIRAR" y reposición segura
-- Ejecutar después del 031.

alter table public.productos
    add column if not exists a_retirar boolean not null default false;

create or replace function public.retirar_vencido_parcial(
    p_producto_id bigint,
    p_cantidad integer,
    p_lote text default null,
    p_ocultar boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_stock integer;
    v_usuario text;
    v_motivo text;
    v_nuevo integer;
begin
    if not public.es_admin() then
        raise exception 'Solo un administrador puede retirar productos';
    end if;

    if coalesce(p_cantidad, 0) <= 0 then
        raise exception 'La cantidad debe ser mayor que cero';
    end if;

    select stock into v_stock
    from public.productos where id = p_producto_id for update;

    if not found then
        raise exception 'Producto no encontrado';
    end if;

    if coalesce(v_stock, 0) < p_cantidad then
        raise exception 'No hay stock suficiente. Hay % unidades.', coalesce(v_stock, 0);
    end if;

    select nombre into v_usuario from public.perfiles where id = auth.uid();
    v_nuevo := v_stock - p_cantidad;

    v_motivo := 'Producto vencido'
        || case when nullif(trim(coalesce(p_lote, '')), '') is not null
                then ' · ' || trim(p_lote) else '' end;

    insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_anterior, stock_nuevo, motivo, usuario, lote)
    values (p_producto_id, 'SALIDA', p_cantidad, v_stock, v_nuevo, v_motivo,
            coalesce(v_usuario, 'Sistema'), nullif(trim(coalesce(p_lote, '')), ''));

    update public.productos
       set stock = v_nuevo,
           a_retirar = (v_nuevo > 0),
           activo = case when p_ocultar and v_nuevo <= 0 then false else activo end
     where id = p_producto_id;
end;
$$;

create or replace function public.reponer_producto(
    p_producto_id bigint,
    p_cantidad integer,
    p_lote text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_stock integer;
    v_retirar boolean;
    v_usuario text;
    v_motivo text;
    v_nuevo integer;
begin
    if not public.es_admin() then
        raise exception 'Solo un administrador puede reponer productos';
    end if;

    if coalesce(p_cantidad, 0) <= 0 then
        raise exception 'La cantidad debe ser mayor que cero';
    end if;

    select stock, a_retirar into v_stock, v_retirar
    from public.productos where id = p_producto_id for update;

    if not found then
        raise exception 'Producto no encontrado';
    end if;

    if coalesce(v_retirar, false) and coalesce(v_stock, 0) > 0 then
        raise exception 'Este producto está marcado A RETIRAR. Primero retira las % unidades vencidas.', v_stock;
    end if;

    select nombre into v_usuario from public.perfiles where id = auth.uid();
    v_nuevo := coalesce(v_stock, 0) + p_cantidad;

    v_motivo := 'Reposición'
        || case when nullif(trim(coalesce(p_lote, '')), '') is not null
                then ' · ' || trim(p_lote) else '' end;

    insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_anterior, stock_nuevo, motivo, usuario, lote)
    values (p_producto_id, 'ENTRADA', p_cantidad, coalesce(v_stock, 0), v_nuevo, v_motivo,
            coalesce(v_usuario, 'Sistema'), nullif(trim(coalesce(p_lote, '')), ''));

    update public.productos
       set stock = v_nuevo,
           a_retirar = false,
           activo = true
     where id = p_producto_id;
end;
$$;

grant execute on function public.retirar_vencido_parcial(bigint, integer, text, boolean) to authenticated;
grant execute on function public.reponer_producto(bigint, integer, text) to authenticated;

notify pgrst, 'reload schema';
