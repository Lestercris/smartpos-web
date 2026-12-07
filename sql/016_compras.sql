-- SmartPOS · 016 · Compras (entrada de mercancía al almacén)
-- Ejecutar en Supabase → SQL Editor → New query → Run.

create table if not exists public.compras (
    id bigserial primary key,
    proveedor_id bigint references public.proveedores(id) on delete set null,
    numero_factura text,
    notas text,
    total numeric(12,2) not null default 0,
    usuario text,
    created_at timestamptz not null default now()
);

create table if not exists public.compra_detalles (
    id bigserial primary key,
    compra_id bigint not null references public.compras(id) on delete cascade,
    producto_id bigint not null references public.productos(id),
    cantidad integer not null check (cantidad > 0),
    costo_unitario numeric(12,2) not null default 0
);

create index if not exists compra_detalles_compra_idx on public.compra_detalles (compra_id);

-- Registra la compra, sus líneas, sube el stock y actualiza el precio de compra
create or replace function public.registrar_compra(
    p_proveedor_id bigint,
    p_numero_factura text,
    p_notas text,
    p_usuario text,
    p_items jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
    v_compra_id bigint;
    v_item jsonb;
    v_total numeric := 0;
begin
    insert into public.compras (proveedor_id, numero_factura, notas, usuario, total)
    values (p_proveedor_id, p_numero_factura, p_notas, p_usuario, 0)
    returning id into v_compra_id;

    for v_item in select * from jsonb_array_elements(p_items)
    loop
        insert into public.compra_detalles (compra_id, producto_id, cantidad, costo_unitario)
        values (
            v_compra_id,
            (v_item->>'id')::bigint,
            (v_item->>'cantidad')::integer,
            coalesce((v_item->>'costo')::numeric, 0)
        );

        update public.productos
           set stock = coalesce(stock, 0) + (v_item->>'cantidad')::integer,
               precio_compra = coalesce((v_item->>'costo')::numeric, precio_compra)
         where id = (v_item->>'id')::bigint;

        insert into public.movimientos_stock (producto_id, tipo, cantidad, motivo, usuario)
        values (
            (v_item->>'id')::bigint,
            'ENTRADA',
            (v_item->>'cantidad')::integer,
            'Compra #' || v_compra_id,
            p_usuario
        );

        v_total := v_total + (v_item->>'cantidad')::numeric * coalesce((v_item->>'costo')::numeric, 0);
    end loop;

    update public.compras set total = v_total where id = v_compra_id;

    return v_compra_id;
end;
$$;

grant execute on function public.registrar_compra(bigint, text, text, text, jsonb) to anon, authenticated;

-- Permisos de lectura para el navegador
grant select, insert, update, delete on public.compras to anon, authenticated;
grant select, insert, update, delete on public.compra_detalles to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

do $$
declare
    v_tabla text;
begin
    foreach v_tabla in array array['compras', 'compra_detalles']
    loop
        if not exists (
            select 1 from pg_policies
            where schemaname = 'public' and tablename = v_tabla and policyname = v_tabla || '_todo'
        ) then
            execute format(
                'create policy %I on public.%I for all to anon, authenticated using (true) with check (true)',
                v_tabla || '_todo', v_tabla
            );
        end if;
    end loop;
end $$;

-- Diagnóstico
select count(*) as compras from public.compras;
