// SmartPOS · Sesión de usuario (Supabase Auth) y permisos por rol
(function () {
    let resolverAuth;
    window.authListo = new Promise((resolver) => { resolverAuth = resolver; });
    window.usuarioActual = null;

    const loginView = document.getElementById('login-view');
    const loginError = document.getElementById('loginError');
    const btnLogin = document.getElementById('btnLogin');
    const campoEmail = document.getElementById('loginEmail');
    const campoPassword = document.getElementById('loginPassword');
    const userChip = document.getElementById('usuario-chip');
    const userNameEl = document.getElementById('usuario-nombre');

    window.nombreUsuario = function () {
        return (window.usuarioActual && window.usuarioActual.nombre) ? window.usuarioActual.nombre : 'Vendedor';
    };

    window.alternarPasswordLogin = function () {
        const input = document.getElementById('loginPassword');
        const boton = document.querySelector('.login-eye');
        if (!input) return;

        const mostrar = input.type === 'password';
        input.type = mostrar ? 'text' : 'password';

        if (boton) boton.textContent = mostrar ? '🙈' : '👁️';
    };

    function mostrarLogin(mensaje) {
        if (loginView) loginView.classList.remove('hidden');
        if (userChip) userChip.classList.add('hidden');

        if (mensaje) {
            loginError.textContent = mensaje;
            loginError.style.display = 'block';
        }

        if (campoPassword) campoPassword.value = '';
        if (campoEmail) campoEmail.focus();
    }

    function ocultarLogin() {
        if (loginView) loginView.classList.add('hidden');
    }

    function aplicarPermisos() {
        const usuario = window.usuarioActual;
        const rol = usuario ? usuario.rol : null;
        const esSuper = rol === 'SUPER_ADMIN';
        const esAdmin = esSuper || rol === 'ADMIN';
        const permisos = (usuario && usuario.permisos) ? usuario.permisos : {};

        const permitido = (modulo) => {
            if (esSuper) return true;
            if (permisos[modulo] === true) return true;
            if (permisos[modulo] === false) return false;
            return esAdmin;
        };

        const tabs = {
            productos: 'tab-productos',
            tickets: 'tab-comprobantes',
            ventas: 'tab-ventas',
            promos: 'tab-promos',
            compras: 'tab-compras',
            clientes: 'tab-clientes',
            proveedores: 'tab-proveedores',
            ajustes: 'tab-ajustes'
        };

        let primeraPermitida = null;

        Object.entries(tabs).forEach(([modulo, tabId]) => {
            const activo = permitido(modulo);
            if (activo && !primeraPermitida) primeraPermitida = tabId;

            const boton = document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
            if (boton) boton.style.display = activo ? '' : 'none';

            const contenido = document.getElementById(tabId);
            if (contenido) {
                if (!activo) contenido.classList.remove('active');
                if (activo) contenido.classList.add('active');
            }
        });

        // Si la pestaña activa no está permitida, se abre la primera disponible
        if (primeraPermitida) {
            document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));

            const primerBoton = document.querySelector(`.tab-btn[data-tab="${primeraPermitida}"]`);
            if (primerBoton) primerBoton.classList.add('active');

            const primerContenido = document.getElementById(primeraPermitida);
            if (primerContenido) primerContenido.classList.add('active');
        }

        const puedeAdministrar = esSuper || Object.keys(tabs).some(permitido);
        document.querySelectorAll('[data-solo-admin]').forEach((el) => {
            el.style.display = puedeAdministrar ? '' : 'none';
        });

        document.querySelectorAll('[data-super-admin]').forEach((el) => {
            el.style.display = esSuper ? '' : 'none';
        });

        const soloLectura = rol === 'INVITADO' || permisos.solo_lectura === true;
        document.body.classList.toggle('solo-lectura', soloLectura);
    }

    function pintarUsuario() {
        if (userNameEl && window.usuarioActual) userNameEl.textContent = window.usuarioActual.nombre;
        if (userChip) userChip.classList.remove('hidden');
        aplicarPermisos();
    }

    async function cargarPerfil(userId, email) {
        let perfil = null;

        try {
            const { data } = await supabaseClient
                .from('perfiles')
                .select('*')
                .eq('id', userId)
                .single();

            perfil = data;
        } catch (err) {
            /* la tabla de perfiles puede no existir todavía */
        }

        window.usuarioActual = perfil
            ? {
                id: userId,
                nombre: perfil.nombre || (email || '').split('@')[0] || 'Vendedor',
                rol: perfil.rol || 'ADMIN',
                permisos: perfil.permisos || {},
                bloqueado: perfil.bloqueado === true
            }
            : {
                id: userId,
                nombre: (email || '').split('@')[0] || 'Vendedor',
                rol: 'ADMIN',
                permisos: {}
            };

        if (perfil && perfil.bloqueado === true) {
            try { await supabaseClient.auth.signOut(); } catch (err) { /* sin conexión */ }
            localStorage.removeItem('smartpos_perfil');
            window.usuarioActual = null;
            mostrarLogin('Tu usuario está bloqueado. Habla con el administrador.');
            return null;
        }

        try {
            localStorage.setItem('smartpos_perfil', JSON.stringify(window.usuarioActual));
        } catch (err) { /* sin espacio */ }

        try { supabaseClient.rpc('registrar_mi_acceso'); } catch (err) { /* opcional */ }

        pintarUsuario();
        return window.usuarioActual;
    }

    async function comprobarSesion() {
        try {
            const { data } = await supabaseClient.auth.getSession();

            if (data && data.session) {
                const perfil = await cargarPerfil(data.session.user.id, data.session.user.email);
                if (!perfil) return;
                ocultarLogin();
                resolverAuth();
                return;
            }
        } catch (err) {
            /* sin conexión */
        }

        // Sin internet: se puede seguir con el último usuario recordado
        if (!navigator.onLine) {
            const guardado = localStorage.getItem('smartpos_perfil');

            if (guardado) {
                try {
                    window.usuarioActual = JSON.parse(guardado);

                    if (window.usuarioActual.bloqueado === true) {
                        mostrarLogin('Tu usuario está bloqueado. Habla con el administrador.');
                        return;
                    }

                    pintarUsuario();
                    ocultarLogin();
                    resolverAuth();
                    return;
                } catch (err) { /* perfil inválido */ }
            }
        }

        mostrarLogin();
    }

    window.iniciarSesion = async function () {
        const email = (campoEmail ? campoEmail.value : '').trim();
        const password = campoPassword ? campoPassword.value : '';

        if (!email || !password) return;

        if (btnLogin) {
            btnLogin.disabled = true;
            btnLogin.textContent = 'Entrando...';
        }
        if (loginError) loginError.style.display = 'none';

        try {
            const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;

            const perfil = await cargarPerfil(data.user.id, data.user.email);
            if (!perfil) return;

            ocultarLogin();
            resolverAuth();
        } catch (err) {
            const texto = /invalid login credentials/i.test(String(err.message || ''))
                ? 'Correo o contraseña incorrectos.'
                : 'No se pudo entrar. Revisa tu conexión e inténtalo otra vez.';

            if (loginError) {
                loginError.textContent = texto;
                loginError.style.display = 'block';
            }
        } finally {
            if (btnLogin) {
                btnLogin.disabled = false;
                btnLogin.textContent = 'Entrar';
            }
        }
    };

    window.cerrarSesion = async function () {
        try { await supabaseClient.auth.signOut(); } catch (err) { /* sin conexión */ }

        localStorage.removeItem('smartpos_perfil');
        window.location.reload();
    };

    // Si vuelve la conexión y no hay usuario, se reintenta la sesión
    window.addEventListener('online', () => {
        if (!window.usuarioActual) comprobarSesion();
    });

    comprobarSesion();
})();
