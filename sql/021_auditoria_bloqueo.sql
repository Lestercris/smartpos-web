-- SmartPOS · 021 · Último acceso, bloqueo, auditoría y duplicar usuarios
-- Ejecutar después del 020.

alter table public.perfiles add column if not exists ultimo_acceso timestamptz;
alter table public.perfiles add column if not exists bloqueado boolean not null default false;

-- Un usuario bloqueado deja de ser admin/super admin
create or replace function public.es_super_admin()
returns boolean language sql security definer set search_path = public stable as $$
    select exists (
        select 1 from public.perfiles
        where id = auth.uid() and rol = 'SUPER_ADMIN' and activo and not bloqueado
    );
$$;

create or replace function public.es_admin()
returns boolean language sql security definer set search_path = public stable as $$
    select exists (
        select 1 from public.perfiles
        where id = auth.uid() and rol in ('SUPER_ADMIN', 'ADMIN') and activo and not bloqueado
    );
$$;

-- Registrar el último acceso al iniciar sesión
create or replace function public.registrar_mi_acceso()
returns void language plpgsql security definer set search_path = public as $$
begin
    update public.perfiles
       set ultimo_acceso = now()
     where id = auth.uid();
end;
$$;

grant execute on function public.registrar_mi_acceso() to authenticated;

-- Historial de cambios
create table if not exists public.auditoria_usuarios (
    id bigserial primary key,
    usuario_id uuid,
    accion text not null,
    detalle text,
    actor_id uuid,
    actor_nombre text,
    created_at timestamptz not null default now()
);

alter table public.auditoria_usuarios enable row level security;

drop policy if exists auditoria_lectura on public.auditoria_usuarios;
create policy auditoria_lectura on public.auditoria_usuarios
    for select to authenticated
    using (public.es_super_admin());

grant select on public.auditoria_usuarios to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Trigger que registra los cambios de los perfiles
create or replace function public.auditar_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    v_actor uuid := auth.uid();
    v_actor_nombre text;
    v_accion text;
    v_detalle text;
begin
    select nombre into v_actor_nombre from public.perfiles where id = v_actor;

    if TG_OP = 'INSERT' then
        v_accion := 'CREADO';
        v_detalle := 'Usuario creado';

    elsif TG_OP = 'UPDATE' then
        -- El último acceso no ensucia el historial
        if new.nombre is not distinct from old.nombre
           and new.rol is not distinct from old.rol
           and new.permisos is not distinct from old.permisos
           and new.bloqueado is not distinct from old.bloqueado
           and new.activo is not distinct from old.activo then
            return new;
        end if;

        v_accion := 'EDITADO';
        v_detalle := concat_ws(', ',
            case when new.nombre is distinct from old.nombre then 'nombre' end,
            case when new.rol is distinct from old.rol then 'rol' end,
            case when new.permisos is distinct from old.permisos then 'permisos' end,
            case when new.bloqueado is distinct from old.bloqueado then 'bloqueo' end,
            case when new.activo is distinct from old.activo then 'activo' end
        );

        if v_detalle is null or v_detalle = '' then
            v_detalle := 'cambios';
        end if;

    else
        v_accion := 'ELIMINADO';
        v_detalle := 'Usuario eliminado';
    end if;

    insert into public.auditoria_usuarios (usuario_id, accion, detalle, actor_id, actor_nombre)
    values (coalesce(new.id, old.id), v_accion, v_detalle, v_actor, coalesce(v_actor_nombre, 'Sistema'));

    return coalesce(new, old);
end;
$$;

drop trigger if exists perfiles_auditoria on public.perfiles;
create trigger perfiles_auditoria
    after insert or update or delete on public.perfiles
    for each row execute function public.auditar_perfil();

-- Contraseña con auditoría
create or replace function public.admin_cambiar_password(
    p_user_id uuid,
    p_password text
)
returns void language plpgsql security definer set search_path = public, extensions as $$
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

    insert into public.auditoria_usuarios (usuario_id, accion, detalle, actor_id, actor_nombre)
    values (
        p_user_id,
        'CONTRASEÑA',
        'Contraseña cambiada',
        auth.uid(),
        coalesce((select nombre from public.perfiles where id = auth.uid()), 'Sistema')
    );
end;
$$;

-- Bloquear / desbloquear de verdad (banea el login en Supabase Auth)
create or replace function public.admin_bloquear_usuario(
    p_user_id uuid,
    p_bloqueado boolean
)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
    if not public.es_super_admin() then
        raise exception 'Solo el super administrador puede bloquear usuarios';
    end if;

    if p_user_id = auth.uid() and p_bloqueado then
        raise exception 'No puedes bloquear tu propio usuario';
    end if;

    update auth.users
       set banned_until = case when p_bloqueado then now() + interval '100 years' else null end,
           updated_at = now()
     where id = p_user_id;

    update public.perfiles
       set bloqueado = p_bloqueado
     where id = p_user_id;
end;
$$;

grant execute on function public.admin_bloquear_usuario(uuid, boolean) to authenticated;

-- Duplicar usuario (copia rol y permisos)
create or replace function public.admin_duplicar_usuario(
    p_origen_id uuid,
    p_email text,
    p_password text,
    p_nombre text
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
    v_rol text;
    v_permisos jsonb;
    v_nuevo uuid;
begin
    if not public.es_super_admin() then
        raise exception 'Solo el super administrador puede duplicar usuarios';
    end if;

    select rol, permisos into v_rol, v_permisos
    from public.perfiles
    where id = p_origen_id;

    if v_rol is null then
        raise exception 'Usuario de origen no encontrado';
    end if;

    v_nuevo := public.admin_crear_usuario(p_email, p_password, p_nombre, v_rol);

    update public.perfiles
       set permisos = v_permisos
     where id = v_nuevo;

    insert into public.auditoria_usuarios (usuario_id, accion, detalle, actor_id, actor_nombre)
    values (
        v_nuevo,
        'DUPLICADO',
        'Copia de otro usuario (rol y permisos)',
        auth.uid(),
        coalesce((select nombre from public.perfiles where id = auth.uid()), 'Sistema')
    );

    return v_nuevo;
end;
$$;

grant execute on function public.admin_duplicar_usuario(uuid, text, text, text) to authenticated;

select email, nombre, rol, bloqueado, ultimo_acceso from public.perfiles order by created_at;
