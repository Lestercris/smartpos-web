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
        const esAdmin = !!(window.usuarioActual && window.usuarioActual.rol === 'ADMIN');

        document.querySelectorAll('[data-solo-admin]').forEach((el) => {
            el.style.display = esAdmin ? '' : 'none';
        });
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
                rol: perfil.rol || 'ADMIN'
            }
            : {
                id: userId,
                nombre: (email || '').split('@')[0] || 'Vendedor',
                rol: 'ADMIN'
            };

        try {
            localStorage.setItem('smartpos_perfil', JSON.stringify(window.usuarioActual));
        } catch (err) { /* sin espacio */ }

        pintarUsuario();
        return window.usuarioActual;
    }

    async function comprobarSesion() {
        try {
            const { data } = await supabaseClient.auth.getSession();

            if (data && data.session) {
                await cargarPerfil(data.session.user.id, data.session.user.email);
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

            await cargarPerfil(data.user.id, data.user.email);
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
