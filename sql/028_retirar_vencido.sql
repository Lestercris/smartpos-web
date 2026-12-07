-- SmartPOS · 028 · Retirar producto vencido
-- Ejecutar después del 027.

create or replace function public.retirar_vencido(
    p_producto_id bigint,
    p_ocultar boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_stock integer;
    v_nombre text;
    v_usuario text;
begin
    if not public.es_admin() then
        raise exception 'Solo un administrador puede retirar productos';
    end if;

    select stock, nombre into v_stock, v_nombre
    from public.productos
    where id = p_producto_id;

    if not found then
        raise exception 'Producto no encontrado';
    end if;

    select nombre into v_usuario from public.perfiles where id = auth.uid();

    if coalesce(v_stock, 0) > 0 then
        insert into public.movimientos_stock (producto_id, tipo, cantidad, stock_anterior, stock_nuevo, motivo, usuario)
        values (p_producto_id, 'SALIDA', v_stock, v_stock, 0, 'Producto vencido', coalesce(v_usuario, 'Sistema'));
    end if;

    update public.productos
       set stock = 0,
           activo = case when p_ocultar then false else activo end
     where id = p_producto_id;
end;
$$;

grant execute on function public.retirar_vencido(bigint, boolean) to authenticated;
