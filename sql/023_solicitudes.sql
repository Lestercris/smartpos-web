-- SmartPOS · 023 · Solicitudes de autorización (cajero → administrador)
-- Ejecutar después del 022.

create table if not exists public.solicitudes (
    id bigserial primary key,
    tipo text not null default 'OTRO' check (tipo in ('DEVOLUCION', 'ANULACION', 'OTRO')),
    venta_id bigint,
    motivo text,
    estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'ATENDIDA', 'RECHAZADA')),
    creada_por uuid,
    creada_por_nombre text,
    respuesta text,
    atendida_por text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.solicitudes enable row level security;

drop policy if exists solicitudes_insert on public.solicitudes;
create policy solicitudes_insert on public.solicitudes
    for insert to authenticated
    with check (creada_por = auth.uid());

drop policy if exists solicitudes_lectura on public.solicitudes;
create policy solicitudes_lectura on public.solicitudes
    for select to authenticated
    using (creada_por = auth.uid() or public.es_admin());

drop policy if exists solicitudes_update on public.solicitudes;
create policy solicitudes_update on public.solicitudes
    for update to authenticated
    using (public.es_admin())
    with check (public.es_admin());

grant select, insert, update on public.solicitudes to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Avisos en tiempo real
do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'solicitudes'
    ) then
        alter publication supabase_realtime add table public.solicitudes;
    end if;
end $$;

select count(*) as solicitudes from public.solicitudes;
