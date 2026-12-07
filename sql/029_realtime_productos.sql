-- SmartPOS · 029 · Realtime de productos
-- Ejecutar después del 028. Mantiene el POS y los avisos sincronizados
-- cuando se retira stock, se oculta un producto o cambia desde el backoffice.

do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'productos'
    ) then
        alter publication supabase_realtime add table public.productos;
    end if;
end $$;

select tablename
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public'
order by tablename;
