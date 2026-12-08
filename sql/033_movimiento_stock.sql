-- SmartPOS · 033 · Movimiento de stock atómico (para cola offline)
-- Ejecutar después del 032.

create or replace function public.registrar_movimiento_stock(
    p_producto_id bigint,
    p_tipo text,
    p_cantidad integer,
    p_motivo text default null,
    p_usuario text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_stock integer;
    v_nuevo integer;
    v_usuario text;
begin
    if not public.es_admin() then
        raise exception 'Solo un administrador puede mover el stock';
    end if;

    if upper(coalesce(p_tipo, '')) not in ('ENTRADA', 'SALIDA') then
        raise exception 'Tipo de movimiento no válido';
    end if;

    if coalesce(p_cantidad, 0) <= 0 then
        raise exception 'La cantidad debe ser mayor que cero';
    end if;

    select stock into v_stock
    from public.productos
    where id = p_producto_id
    for update;

    if not found then
        raise exception 'Producto no encontrado';
    end if;

    v_nuevo := case when upper(p_tipo) = 'ENTRADA'
                    then coalesce(v_stock, 0) + p_cantidad
                    else coalesce(v_stock, 0) - p_cantidad end;

    if v_nuevo < 0 then
        raise exception 'No hay stock suficiente. Hay % unidades.', coalesce(v_stock, 0);
    end if;

    select nombre into v_usuario from public.perfiles where id = auth.uid();

    insert into public.movimientos_stock (
        producto_id, tipo, cantidad, stock_anterior, stock_nuevo, motivo, usuario
    ) values (
        p_producto_id, upper(p_tipo), p_cantidad, coalesce(v_stock, 0), v_nuevo,
        p_motivo, coalesce(p_usuario, v_usuario, 'Sistema')
    );

    update public.productos set stock = v_nuevo where id = p_producto_id;
end;
$$;

grant execute on function public.registrar_movimiento_stock(bigint, text, integer, text, text) to authenticated;

notify pgrst, 'reload schema';
