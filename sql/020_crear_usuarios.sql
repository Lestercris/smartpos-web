-- SmartPOS · 020 · Roles ampliados y creación de usuarios desde el backoffice
-- Ejecutar después del 019.

-- 1) Roles nuevos
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check
    check (rol in ('SUPER_ADMIN', 'ADMIN', 'GERENTE', 'CAJERO', 'INVITADO'));

-- 2) Permisos por defecto según el rol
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
        when v_rol = 'GERENTE' then
            '{"productos":true,"tickets":true,"ventas":true,"promos":true,"compras":true,"clientes":true,"proveedores":true,"ajustes":false}'::jsonb
        when v_rol = 'INVITADO' then
            '{"productos":true,"tickets":true,"ventas":true,"promos":false,"compras":false,"clientes":true,"proveedores":true,"ajustes":false,"solo_lectura":true}'::jsonb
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

-- 3) Crear usuario desde el backoffice (solo super administrador)
create or replace function public.admin_crear_usuario(
    p_email text,
    p_password text,
    p_nombre text,
    p_rol text
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, auth
as $$
declare
    v_id uuid := gen_random_uuid();
    v_email text := lower(trim(p_email));
    v_rol text := upper(coalesce(nullif(trim(p_rol), ''), 'CAJERO'));
    v_tipo_id text;
begin
    if not public.es_super_admin() then
        raise exception 'Solo el super administrador puede crear usuarios';
    end if;

    if v_email = '' or position('@' in v_email) = 0 then
        raise exception 'Correo no válido';
    end if;

    if length(coalesce(p_password, '')) < 6 then
        raise exception 'La contraseña debe tener al menos 6 caracteres';
    end if;

    if v_rol not in ('SUPER_ADMIN', 'ADMIN', 'GERENTE', 'CAJERO', 'INVITADO') then
        raise exception 'Rol no válido';
    end if;

    if exists (select 1 from auth.users where lower(email) = v_email) then
        raise exception 'Ya existe un usuario con ese correo';
    end if;

    insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, created_at, updated_at,
        raw_app_meta_data, raw_user_meta_data,
        is_super_admin, confirmation_token, recovery_token,
        email_change_token_new, email_change
    ) values (
        '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
        v_email, extensions.crypt(p_password, extensions.gen_salt('bf')),
        now(), now(), now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('nombre', coalesce(nullif(trim(p_nombre), ''), split_part(v_email, '@', 1)), 'rol', v_rol),
        false,
        encode(extensions.gen_random_bytes(16), 'hex'),
        encode(extensions.gen_random_bytes(16), 'hex'),
        encode(extensions.gen_random_bytes(16), 'hex'),
        encode(extensions.gen_random_bytes(16), 'hex')
    );

    select data_type into v_tipo_id
    from information_schema.columns
    where table_schema = 'auth' and table_name = 'identities' and column_name = 'id';

    if v_tipo_id = 'uuid' then
        insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
        values (gen_random_uuid(), v_id, jsonb_build_object('sub', v_id::text, 'email', v_email), 'email', v_id::text, now(), now(), now());
    else
        insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
        values (gen_random_uuid()::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email), 'email', v_id::text, now(), now(), now());
    end if;

    update public.perfiles
    set rol = v_rol,
        nombre = coalesce(nullif(trim(p_nombre), ''), split_part(v_email, '@', 1)),
        email = v_email,
        activo = true
    where id = v_id;

    return v_id;
end;
$$;

grant execute on function public.admin_crear_usuario(text, text, text, text) to authenticated;

select email, nombre, rol from public.perfiles order by created_at;
