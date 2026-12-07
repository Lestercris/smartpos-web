-- SmartPOS · 030 · Permisos de escritura en productos e imágenes
-- Ejecutar después del 029.

alter table public.productos enable row level security;

drop policy if exists productos_auth on public.productos;
create policy productos_auth on public.productos
    for all to authenticated
    using (true)
    with check (true);

grant select, insert, update, delete on public.productos to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Imágenes de productos (bucket productos-imagenes)
drop policy if exists productos_imagenes_auth on storage.objects;
create policy productos_imagenes_auth on storage.objects
    for all to authenticated
    using (bucket_id = 'productos-imagenes')
    with check (bucket_id = 'productos-imagenes');

select policyname, cmd, roles
from pg_policies
where schemaname = 'public' and tablename = 'productos';
