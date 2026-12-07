-- SmartPOS · 019 · Super administrador, roles y permisos por módulo
-- Ejecutar después del 018.

-- 1) Permisos por módulo y rol SUPER_ADMIN
alter table public.perfiles add column if not exists permisos jsonb not null default '{}'::jsonb;

alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check
    check (rol in ('SUPER_ADMIN', 'ADMIN', 'CAJERO'));

-- 2) ¿Es super administrador?
create or replace function public.es_super_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select exists (
        select 1 from public.perfiles
        where id = auth.uid() and rol = 'SUPER_ADMIN' and activo
    );
$$;

grant execute on function public.es_super_admin() to authenticated;

-- 3) El administrador incluye al super administrador
create or replace function public.es_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select exists (
        select 1 from public.perfiles
        where id = auth.uid() and rol in ('SUPER_ADMIN', 'ADMIN') and activo
    );
$$;

-- 4) Trigger: primer usuario = SUPER_ADMIN, con permisos completos
create or replace function public.crear_perfil_nuevo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rol text;
    v_permisos jsonb;
begin
    v_rol := coalesce(new.raw_user_meta_data->>'rol', null);

    if v_rol is null then
        v_rol := case when not exists (select 1 from public.perfiles) then 'SUPER_ADMIN' else 'CAJERO' end;
    end if;

    v_permisos := case
        when v_rol in ('SUPER_ADMIN', 'ADMIN') then
            '{"productos":true,"tickets":true,"ventas":true,"promos":true,"compras":true,"clientes":true,"proveedores":true,"ajustes":true}'::jsonb
        else
            '{"pos":true,"caja":true}'::jsonb
    end;

    insert into public.perfiles (id, email, nombre, rol, permisos)
    values (
        new.id,
        new.email,
        coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email, '@', 1)),
        v_rol,
        v_permisos
    )
    on conflict (id) do nothing;

    return new;
end;
$$;

-- 5) Si ya hay usuarios, el más antiguo pasa a SUPER_ADMIN
update public.perfiles
set rol = 'SUPER_ADMIN',
    permisos = '{"productos":true,"tickets":true,"ventas":true,"promos":true,"compras":true,"clientes":true,"proveedores":true,"ajustes":true}'::jsonb
where id = (
    select id from public.perfiles order by created_at asc limit 1
)
and not exists (
    select 1 from public.perfiles where rol = 'SUPER_ADMIN'
);

-- Administradores existentes: permisos completos por defecto
update public.perfiles
set permisos = '{"productos":true,"tickets":true,"ventas":true,"promos":true,"compras":true,"clientes":true,"proveedores":true,"ajustes":true}'::jsonb
where rol in ('SUPER_ADMIN', 'ADMIN')
  and (permisos is null or permisos = '{}'::jsonb);

-- 6) Perfiles: solo el super administrador gestiona a los demás
drop policy if exists perfiles_lectura on public.perfiles;
drop policy if exists perfiles_admin on public.perfiles;

create policy perfiles_lectura on public.perfiles
    for select to authenticated
    using (id = auth.uid() or public.es_super_admin());

create policy perfiles_admin on public.perfiles
    for all to authenticated
    using (public.es_super_admin())
    with check (public.es_super_admin());

-- 7) Diagnóstico
select email, nombre, rol, permisos
from public.perfiles
order by created_at;
