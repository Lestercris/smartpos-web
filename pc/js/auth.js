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

    // ---------- PIN offline (solo para entrar sin internet) ----------
    const PINES_KEY = 'smartpos_pines';

    function leerPines() {
        try { return JSON.parse(localStorage.getItem(PINES_KEY) || '{}'); } catch (err) { return {}; }
    }

    function guardarPines(pines) {
        try { localStorage.setItem(PINES_KEY, JSON.stringify(pines)); } catch (err) { /* sin espacio */ }
    }

    function pinDe(email) {
        const pines = leerPines();
        return pines[String(email || '').toLowerCase()] || null;
    }

    function saltAleatoria() {
        const bytes = new Uint8Array(16);

        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }

        return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    async function hashPin(pin, salt) {
        if (!window.crypto || !window.crypto.subtle) {
            throw new Error('Este navegador no permite guardar el PIN');
        }

        const encoder = new TextEncoder();
        const clave = await window.crypto.subtle.importKey(
            'raw', encoder.encode(pin), 'PBKDF2', false, ['deriveBits']
        );

        const bits = await window.crypto.subtle.deriveBits(
            { name: 'PBKDF2', salt: encoder.encode(salt), iterations: 120000, hash: 'SHA-256' },
            clave,
            256
        );

        return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    window.abrirModalPin = function () {
        if (!window.usuarioActual) return;

        document.getElementById('pinNuevo').value = '';
        document.getElementById('pinRepetir').value = '';
        document.getElementById('pinError').style.display = 'none';
        document.getElementById('modalPin').classList.remove('hidden');
    };

    window.cerrarModalPin = function () {
        document.getElementById('modalPin').classList.add('hidden');
    };

    window.guardarPinOffline = async function () {
        const pin = document.getElementById('pinNuevo').value.trim();
        const repetir = document.getElementById('pinRepetir').value.trim();
        const errorEl = document.getElementById('pinError');

        const mostrarError = (texto) => {
            errorEl.textContent = texto;
            errorEl.style.display = 'block';
        };

        if (!/^\d{4,6}$/.test(pin)) return mostrarError('El PIN debe tener entre 4 y 6 dígitos.');
        if (pin !== repetir) return mostrarError('Los PIN no coinciden.');

        try {
            const salt = saltAleatoria();
            const hash = await hashPin(pin, salt);
            const email = String(window.usuarioActual.email || '').toLowerCase();

            if (!email) return mostrarError('Tu usuario no tiene correo asociado.');

            const pines = leerPines();
            pines[email] = {
                id: window.usuarioActual.id,
                nombre: window.usuarioActual.nombre,
                rol: window.usuarioActual.rol,
                permisos: window.usuarioActual.permisos || {},
                email,
                salt,
                hash,
                actualizado: Date.now()
            };

            guardarPines(pines);
            cerrarModalPin();

            if (typeof window.mostrarNotificacion === 'function') {
                window.mostrarNotificacion('PIN guardado para entrar sin conexión', 'success');
            }
        } catch (err) {
            mostrarError(err.message || 'No se pudo guardar el PIN.');
        }
    };

    function mostrarLogin(mensaje, email) {
        if (loginView) loginView.classList.remove('hidden');
        if (userChip) userChip.classList.add('hidden');

        const sinRed = typeof navigator !== 'undefined' && navigator.onLine === false;
        const label = document.getElementById('loginPasswordLabel');
        const hint = document.querySelector('.login-hint');

        if (sinRed) {
            if (label) label.textContent = 'PIN (sin conexión)';
            if (campoPassword) {
                campoPassword.placeholder = '••••';
                campoPassword.autocomplete = 'off';
            }
            if (hint) hint.textContent = 'Sin internet: entra con tu PIN de 4 a 6 dígitos.';
        } else {
            if (label) label.textContent = 'Contraseña';
            if (campoPassword) {
                campoPassword.placeholder = '••••••••';
                campoPassword.autocomplete = 'current-password';
            }
            if (hint) hint.textContent = '¿No tienes cuenta? Pide al administrador que te cree una.';
        }

        if (mensaje) {
            loginError.textContent = mensaje;
            loginError.style.display = 'block';
        }

        if (email && campoEmail) campoEmail.value = email;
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

        if (perfil) {
            window.usuarioActual = {
                id: userId,
                email: email || '',
                nombre: perfil.nombre || (email || '').split('@')[0] || 'Vendedor',
                rol: perfil.rol || 'CAJERO',
                permisos: perfil.permisos || {},
                bloqueado: perfil.bloqueado === true
            };
        } else {
            // Sin conexión: se usa el último perfil guardado; nunca se asciende a ADMIN
            let cache = null;

            try {
                cache = JSON.parse(localStorage.getItem('smartpos_perfil') || 'null');
            } catch (err) {
                cache = null;
            }

            window.usuarioActual = (cache && cache.id === userId)
                ? { ...cache, id: userId, email: email || cache.email || '' }
                : {
                    id: userId,
                    email: email || '',
                    nombre: (email || '').split('@')[0] || 'Vendedor',
                    rol: 'CAJERO',
                    permisos: {}
                };
        }

        // Mantener actualizado el registro del PIN (rol/permisos) cuando hay conexión
        if (perfil && navigator.onLine && window.usuarioActual.email) {
            try {
                const pines = leerPines();
                const clave = String(window.usuarioActual.email).toLowerCase();

                if (pines[clave]) {
                    pines[clave].nombre = window.usuarioActual.nombre;
                    pines[clave].rol = window.usuarioActual.rol;
                    pines[clave].permisos = window.usuarioActual.permisos || {};
                    guardarPines(pines);
                }
            } catch (err) { /* opcional */ }
        }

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

                // Sin internet y con PIN configurado: se pide el PIN
                if (typeof navigator !== 'undefined' && navigator.onLine === false && pinDe(data.session.user.email)) {
                    window.usuarioActual = null;
                    mostrarLogin('', data.session.user.email);
                    return;
                }

                ocultarLogin();
                resolverAuth();
                return;
            }
        } catch (err) {
            /* sin conexión */
        }

        // Sin internet: se puede seguir con el último usuario recordado
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            const guardado = localStorage.getItem('smartpos_perfil');

            if (guardado) {
                try {
                    const cache = JSON.parse(guardado);

                    if (cache.bloqueado === true) {
                        mostrarLogin('Tu usuario está bloqueado. Habla con el administrador.');
                        return;
                    }

                    // Con PIN configurado, se exige el PIN al abrir sin internet
                    if (cache.email && pinDe(cache.email)) {
                        mostrarLogin('', cache.email);
                        return;
                    }

                    window.usuarioActual = cache;
                    pintarUsuario();
                    ocultarLogin();
                    resolverAuth();
                    return;
                } catch (err) { /* perfil inválido */ }
            }
        }

        mostrarLogin();
    }

    async function iniciarSesionConPin(email, pin) {
        const mostrarError = (texto) => {
            if (loginError) {
                loginError.textContent = texto;
                loginError.style.display = 'block';
            }
        };

        const registro = pinDe(email);

        if (!registro) {
            return mostrarError('No hay PIN para ese correo. Conéctate a internet y entra con tu contraseña.');
        }

        if (!/^\d{4,6}$/.test(pin)) {
            return mostrarError('El PIN debe tener entre 4 y 6 dígitos.');
        }

        try {
            const hash = await hashPin(pin, registro.salt);

            if (hash !== registro.hash) {
                return mostrarError('PIN incorrecto.');
            }

            window.usuarioActual = (() => {
                let cache = null;

                try {
                    cache = JSON.parse(localStorage.getItem('smartpos_perfil') || 'null');
                } catch (err) {
                    cache = null;
                }

                if (!cache || String(cache.email || '').toLowerCase() !== String(email).toLowerCase()) {
                    cache = null;
                }

                const roles = [cache && cache.rol, registro.rol].filter(Boolean);
                let rol = 'CAJERO';

                if (roles.includes('SUPER_ADMIN')) rol = 'SUPER_ADMIN';
                else if (roles.includes('ADMIN')) rol = 'ADMIN';
                else if (roles.length) rol = roles[0];

                const permisosCache = (cache && cache.permisos && Object.keys(cache.permisos).length)
                    ? cache.permisos
                    : null;
                const permisos = permisosCache || registro.permisos || {};

                return {
                    id: registro.id,
                    email,
                    nombre: (cache && cache.nombre) || registro.nombre,
                    rol,
                    permisos
                };
            })();

            try {
                localStorage.setItem('smartpos_perfil', JSON.stringify(window.usuarioActual));
            } catch (err) { /* sin espacio */ }

            pintarUsuario();
            ocultarLogin();
            resolverAuth();
        } catch (err) {
            mostrarError(err.message || 'No se pudo verificar el PIN.');
        }
    }

    function conTiempoLimite(promesa, ms) {
        return Promise.race([
            promesa,
            new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('timeout')), ms))
        ]);
    }

    window.iniciarSesion = async function () {
        const email = (campoEmail ? campoEmail.value : '').trim();
        const password = campoPassword ? campoPassword.value : '';

        if (!email || !password) return;

        // Sin internet: se entra con PIN, nunca con la contraseña
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return iniciarSesionConPin(email, password);
        }

        if (btnLogin) {
            btnLogin.disabled = true;
            btnLogin.textContent = 'Entrando...';
        }
        if (loginError) loginError.style.display = 'none';

        try {
            const { data, error } = await conTiempoLimite(
                supabaseClient.auth.signInWithPassword({ email, password }),
                8000
            );
            if (error) throw error;

            const perfil = await cargarPerfil(data.user.id, data.user.email);
            if (!perfil) return;

            ocultarLogin();
            resolverAuth();

            // Si no tiene PIN, se ofrece configurarlo (solo se usa sin conexión)
            if (!pinDe(email)) {
                setTimeout(() => {
                    if (window.usuarioActual) abrirModalPin();
                }, 900);
            }
        } catch (err) {
            const texto = String((err && err.message) || '');
            const esRed = /failed to fetch|network|load failed|fetch|timeout|conexión/i.test(texto);

            // El navegador dice "en línea" pero Supabase no responde: se usa el PIN
            if (esRed && pinDe(email)) {
                if (/^\d{4,6}$/.test(password)) {
                    return iniciarSesionConPin(email, password);
                }

                if (loginError) {
                    loginError.textContent = 'Sin conexión. Entra con tu PIN de 4 a 6 dígitos.';
                    loginError.style.display = 'block';
                }
                return;
            }

            const mensaje = /invalid login credentials/i.test(texto)
                ? 'Correo o contraseña incorrectos.'
                : 'No se pudo entrar. Revisa tu conexión e inténtalo otra vez.';

            if (loginError) {
                loginError.textContent = mensaje;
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
