// SmartPOS · Backoffice de usuarios (solo super administrador)
const MODULOS = [
    ['productos', 'Productos'],
    ['tickets', 'Tickets'],
    ['ventas', 'Ventas y reportes'],
    ['promos', 'Promociones'],
    ['compras', 'Compras'],
    ['clientes', 'Clientes'],
    ['proveedores', 'Proveedores'],
    ['ajustes', 'Ajustes']
];

let perfilActual = null;
let usuarios = [];
let editandoId = null;
let permisosId = null;
let passwordId = null;

const $ = (id) => document.getElementById(id);

function mostrarLogin() {
    $('bo-login').classList.remove('hidden');
    $('bo-app').classList.add('hidden');
    $('bo-denied').classList.add('hidden');
}

function mostrarDenegado() {
    $('bo-login').classList.add('hidden');
    $('bo-app').classList.add('hidden');
    $('bo-denied').classList.remove('hidden');
}

function mostrarApp() {
    $('bo-login').classList.add('hidden');
    $('bo-denied').classList.add('hidden');
    $('bo-app').classList.remove('hidden');
}

async function iniciar() {
    try {
        const { data } = await supabaseClient.auth.getSession();

        if (!data || !data.session) {
            mostrarLogin();
            return;
        }

        const { data: perfil, error } = await supabaseClient
            .from('perfiles')
            .select('*')
            .eq('id', data.session.user.id)
            .single();

        if (error || !perfil) {
            mostrarLogin();
            return;
        }

        if (perfil.rol !== 'SUPER_ADMIN' || perfil.activo === false) {
            mostrarDenegado();
            return;
        }

        perfilActual = perfil;
        $('boUsuario').textContent = perfil.nombre || perfil.email || 'Super administrador';
        mostrarApp();
        await cargarUsuarios();
    } catch (err) {
        mostrarLogin();
    }
}

async function entrar() {
    const email = $('boEmail').value.trim();
    const password = $('boPassword').value;
    const errorEl = $('boError');
    const boton = $('boBtnLogin');

    if (!email || !password) return;

    boton.disabled = true;
    boton.textContent = 'Entrando...';
    errorEl.style.display = 'none';

    try {
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) throw error;

        window.location.reload();
    } catch (err) {
        errorEl.textContent = /invalid login credentials/i.test(String(err.message || ''))
            ? 'Correo o contraseña incorrectos.'
            : 'No se pudo entrar. Revisa la conexión.';
        errorEl.style.display = 'block';
    } finally {
        boton.disabled = false;
        boton.textContent = 'Entrar';
    }
}

async function salir() {
    try { await supabaseClient.auth.signOut(); } catch (err) { /* sin conexión */ }
    window.location.href = '../index.html';
}

async function cargarUsuarios() {
    const tbody = $('boUsuarios');
    tbody.innerHTML = '<tr><td colspan="6" class="empty">Cargando...</td></tr>';

    try {
        const { data, error } = await supabaseClient
            .from('perfiles')
            .select('*')
            .order('nombre');

        if (error) throw error;

        usuarios = data || [];
        renderUsuarios();
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty">No se pudieron cargar los usuarios. ¿Ejecutaste el sql/019?</td></tr>';
    }
}

function resumenModulos(usuario) {
    if (usuario.rol === 'SUPER_ADMIN') return 'Todos';

    const permisos = usuario.permisos || {};
    const activos = MODULOS.filter(([clave]) => permisos[clave] === true).length;

    if (activos === 0) return 'Ninguno';
    return `${activos} de ${MODULOS.length}`;
}

function renderUsuarios() {
    const tbody = $('boUsuarios');

    if (!usuarios.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty">No hay usuarios</td></tr>';
        return;
    }

    tbody.innerHTML = usuarios.map((usuario) => {
        const claseRol = usuario.rol === 'SUPER_ADMIN'
            ? 'bo-rol-super'
            : (usuario.rol === 'ADMIN' ? 'bo-rol-admin' : 'bo-rol-cajero');

        const nombreRol = usuario.rol === 'SUPER_ADMIN'
            ? 'Super admin'
            : (usuario.rol === 'ADMIN' ? 'Administrador' : 'Cajero');

        const estado = usuario.activo === false
            ? '<span style="color:#b91c1c;font-weight:600;">Inactivo</span>'
            : '<span style="color:#059669;font-weight:600;">Activo</span>';

        return `<tr>
            <td><b>${escapar(usuario.nombre || '-')}</b></td>
            <td>${escapar(usuario.email || '-')}</td>
            <td><span class="bo-badge-rol ${claseRol}">${nombreRol}</span></td>
            <td>${resumenModulos(usuario)}</td>
            <td>${estado}</td>
            <td class="td-acciones">
                <button class="btn-icon btn-editar" title="Editar" onclick="abrirEditar('${usuario.id}')">✏️</button>
                <button class="btn-icon btn-stock" title="Permisos" onclick="abrirPermisos('${usuario.id}')">🔐</button>
                <button class="btn-icon btn-print" title="Contraseña" onclick="abrirPassword('${usuario.id}')">🔑</button>
            </td>
        </tr>`;
    }).join('');
}

function escapar(texto) {
    return String(texto == null ? '' : texto)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function cerrarModal(id) {
    $(id).classList.add('hidden');
}

window.abrirEditar = function (id) {
    const usuario = usuarios.find(u => u.id === id);
    if (!usuario) return;

    editandoId = id;
    $('boNombre').value = usuario.nombre || '';
    $('boRol').value = usuario.rol || 'CAJERO';
    $('boActivo').checked = usuario.activo !== false;
    $('boModalUsuario').classList.remove('hidden');
};

window.guardarUsuario = async function () {
    if (!editandoId) return;

    const nombre = $('boNombre').value.trim();
    const rol = $('boRol').value;
    const activo = $('boActivo').checked;

    if (!nombre) return alerta('Escribe el nombre');

    const soyYo = perfilActual && perfilActual.id === editandoId;
    if (soyYo && !activo) return alerta('No puedes desactivar tu propio usuario');
    if (soyYo && rol !== 'SUPER_ADMIN') return alerta('No puedes quitarte el rol de super administrador');
    if (soyYo && perfilActual.rol !== 'SUPER_ADMIN') return alerta('No puedes cambiar tu propio rol');

    try {
        const { error } = await supabaseClient
            .from('perfiles')
            .update({ nombre, rol, activo })
            .eq('id', editandoId);

        if (error) throw error;

        if (soyYo) perfilActual.nombre = nombre;

        cerrarModal('boModalUsuario');
        editandoId = null;
        await cargarUsuarios();
    } catch (err) {
        alerta('No se pudo guardar: ' + (err.message || 'error'));
    }
};

window.abrirPermisos = function (id) {
    const usuario = usuarios.find(u => u.id === id);
    if (!usuario) return;

    permisosId = id;
    $('boPermisosTitulo').textContent = 'Permisos de ' + (usuario.nombre || usuario.email || '');

    const porDefecto = usuario.rol === 'SUPER_ADMIN' || usuario.rol === 'ADMIN';
    const permisos = usuario.permisos || {};

    $('boPermisosGrid').innerHTML = MODULOS.map(([clave, nombre]) => {
        const marcado = permisos[clave] !== undefined ? permisos[clave] === true : porDefecto;
        return `<label class="bo-permiso">
            <input type="checkbox" data-modulo="${clave}" ${marcado ? 'checked' : ''}>
            <span>${nombre}</span>
        </label>`;
    }).join('');

    const otros = usuarios.filter(u => u.id !== id);
    $('boCopiarDe').innerHTML = '<option value="">— No copiar —</option>' +
        otros.map(u => `<option value="${u.id}">${escapar(u.nombre || u.email)}</option>`).join('');

    $('boModalPermisos').classList.remove('hidden');
};

window.copiarPermisos = async function (origenId) {
    if (!origenId) return;

    const origen = usuarios.find(u => u.id === origenId);
    if (!origen) return;

    const porDefecto = origen.rol === 'SUPER_ADMIN' || origen.rol === 'ADMIN';
    const permisos = origen.permisos || {};

    document.querySelectorAll('#boPermisosGrid input[data-modulo]').forEach((input) => {
        const clave = input.dataset.modulo;
        input.checked = permisos[clave] !== undefined ? permisos[clave] === true : porDefecto;
    });
};

window.guardarPermisos = async function () {
    if (!permisosId) return;

    const permisos = {};
    document.querySelectorAll('#boPermisosGrid input[data-modulo]').forEach((input) => {
        permisos[input.dataset.modulo] = input.checked;
    });

    try {
        const { error } = await supabaseClient
            .from('perfiles')
            .update({ permisos })
            .eq('id', permisosId);

        if (error) throw error;

        cerrarModal('boModalPermisos');
        permisosId = null;
        await cargarUsuarios();
    } catch (err) {
        alerta('No se pudieron guardar los permisos: ' + (err.message || 'error'));
    }
};

window.abrirPassword = function (id) {
    const usuario = usuarios.find(u => u.id === id);
    if (!usuario) return;

    passwordId = id;
    $('boPasswordUsuario').textContent = `${usuario.nombre || ''} (${usuario.email || ''})`;
    $('boPasswordNueva').value = '';
    $('boPasswordRepetir').value = '';
    $('boModalPassword').classList.remove('hidden');
};

window.guardarPassword = async function () {
    if (!passwordId) return;

    const nueva = $('boPasswordNueva').value;
    const repetir = $('boPasswordRepetir').value;

    if (nueva.length < 6) return alerta('La contraseña debe tener al menos 6 caracteres');
    if (nueva !== repetir) return alerta('Las contraseñas no coinciden');

    try {
        const { error } = await supabaseClient.rpc('admin_cambiar_password', {
            p_user_id: passwordId,
            p_password: nueva
        });

        if (error) throw error;

        cerrarModal('boModalPassword');
        passwordId = null;
        alerta('Contraseña actualizada', 'ok');
    } catch (err) {
        alerta('No se pudo cambiar: ' + (err.message || 'error'));
    }
};

function alerta(mensaje, tipo) {
    const contenedor = document.createElement('div');
    contenedor.textContent = mensaje;
    contenedor.style.cssText = `
        position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
        background: ${tipo === 'ok' ? '#059669' : '#dc2626'}; color: #fff;
        padding: 12px 22px; border-radius: 10px; font-family: inherit;
        font-size: 14px; font-weight: 600; z-index: 5000;
        box-shadow: 0 10px 24px -10px rgba(0,0,0,0.5);
    `;
    document.body.appendChild(contenedor);
    setTimeout(() => contenedor.remove(), 3000);
}

iniciar();
