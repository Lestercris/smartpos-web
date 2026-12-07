-- SmartPOS · 026 · Realtime para el panel (ventas y compras)
-- Ejecutar después del 025. Sin esto, el panel solo se actualiza al recargar.

do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ventas'
    ) then
        alter publication supabase_realtime add table public.ventas;
    end if;

    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'compras'
    ) then
        alter publication supabase_realtime add table public.compras;
    end if;
end $$;

select tablename
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public'
order by tablename;
