-- SmartPOS · 018 · Usuarios, roles y seguridad
-- IMPORTANTE: ejecutar DESPUÉS de subir la versión con login y de crear los usuarios
-- en Supabase → Authentication → Users. Si se ejecuta antes, la app antigua deja de ver datos.

-- 1) Perfiles (nombre y rol de cada usuario de Auth)
create table if not exists public.perfiles (
    id uuid primary key references auth.users(id) on delete cascade,
    email text,
    nombre text not null,
    rol text not null default 'CAJERO' check (rol in ('ADMIN', 'CAJERO')),
    activo boolean not null default true,
    created_at timestamptz not null default now()
);

alter table public.perfiles add column if not exists email text;

alter table public.perfiles enable row level security;

-- 2) ¿El usuario actual es administrador?
create or replace function public.es_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select exists (
        select 1 from public.perfiles
        where id = auth.uid() and rol = 'ADMIN' and activo
    );
$$;

grant execute on function public.es_admin() to authenticated;

-- 2b) Cambiar la contraseña de un usuario (solo administrador)
create extension if not exists pgcrypto with schema extensions;

create or replace function public.admin_cambiar_password(
    p_user_id uuid,
    p_password text
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
    if not public.es_admin() then
        raise exception 'Solo el administrador puede cambiar contraseñas';
    end if;

    if length(coalesce(p_password, '')) < 6 then
        raise exception 'La contraseña debe tener al menos 6 caracteres';
    end if;

    update auth.users
       set encrypted_password = crypt(p_password, gen_salt('bf')),
           updated_at = now()
     where id = p_user_id;

    if not found then
        raise exception 'Usuario no encontrado';
    end if;
end;
$$;

grant execute on function public.admin_cambiar_password(uuid, text) to authenticated;

-- 3) Crear perfil automáticamente al crear un usuario en Auth
create or replace function public.crear_perfil_nuevo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rol text;
begin
    v_rol := coalesce(new.raw_user_meta_data->>'rol', null);

    -- El primer usuario del sistema queda como administrador
    if v_rol is null then
        v_rol := case when not exists (select 1 from public.perfiles) then 'ADMIN' else 'CAJERO' end;
    end if;

    insert into public.perfiles (id, email, nombre, rol)
    values (
        new.id,
        new.email,
        coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email, '@', 1)),
        v_rol
    )
    on conflict (id) do nothing;

    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.crear_perfil_nuevo();

-- 4) Perfiles para los usuarios que ya existan (el más antiguo queda como ADMIN)
insert into public.perfiles (id, email, nombre, rol)
select
    id,
    email,
    coalesce(raw_user_meta_data->>'nombre', split_part(email, '@', 1)),
    case
        when row_number() over (order by created_at) = 1 then 'ADMIN'
        else 'CAJERO'
    end
from auth.users
on conflict (id) do nothing;

-- 5) Quitar las políticas antiguas (permitían acceso anónimo)
do $$
declare r record;
begin
    for r in
        select tablename, policyname
        from pg_policies
        where schemaname = 'public'
    loop
        execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
    end loop;
end $$;

-- 6) Políticas nuevas: solo usuarios autenticados
do $$
declare t text;
begin
    foreach t in array array[
        'productos', 'ventas', 'venta_detalles', 'devoluciones', 'devolucion_detalles',
        'movimientos_stock', 'promociones', 'clientes', 'proveedores', 'categorias',
        'subcategorias', 'ubicaciones', 'unidades_medida', 'tipos_documento',
        'smartpos_config', 'compras', 'compra_detalles', 'escaneos'
    ]
    loop
        if exists (
            select 1 from information_schema.tables
            where table_schema = 'public' and table_name = t
        ) then
            execute format('alter table public.%I enable row level security', t);
            execute format(
                'create policy %I on public.%I for all to authenticated using (true) with check (true)',
                t || '_auth', t
            );
        end if;
    end loop;
end $$;

-- 7) El escáner móvil (sin login) solo puede insertar escaneos
create policy escaneos_anon_insert on public.escaneos
    for insert to anon with check (true);

-- 8) Perfiles: cada uno ve el suyo; el administrador ve y edita todos
create policy perfiles_lectura on public.perfiles
    for select to authenticated
    using (id = auth.uid() or public.es_admin());

create policy perfiles_admin on public.perfiles
    for all to authenticated
    using (public.es_admin())
    with check (public.es_admin());

-- 9) Permisos
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- 10) Realtime para escaneos
do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'escaneos'
    ) then
        alter publication supabase_realtime add table public.escaneos;
    end if;
end $$;

-- 11) Diagnóstico: usuarios y roles
select p.id, u.email, p.nombre, p.rol
from public.perfiles p
left join auth.users u on u.id = p.id
order by p.created_at;
