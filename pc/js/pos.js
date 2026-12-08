document.addEventListener('DOMContentLoaded', () => {
    
    // ==================== VARIABLES GLOBALES ====================
    const nombreUsuario = (typeof window.nombreUsuario === 'function')
        ? window.nombreUsuario
        : function () { return 'Vendedor'; };

    let carrito = [];
    let IVA_RATE = (typeof SMARTPOS_CONFIG !== 'undefined' && SMARTPOS_CONFIG.IVA_RATE) ? SMARTPOS_CONFIG.IVA_RATE : 0.18;
    let turnoActual = null; // Variable global para saber si hay caja abierta
    
    let listaCategorias = [], listaProveedores = [], listaUbicaciones = [], listaUMedidas = [], listaTiposDoc = [];
    let todosLosProductos = [], productosFiltrados = [], paginaActual = 1, itemsPorPagina = 10;
    let mostrarOcultos = false;
    let listaPromociones = [];
    let promocionEditando = null;
    let listaClientesVenta = [];

    const inputCode = document.getElementById('posCode');
    const cartBody = document.getElementById('cartBody');

    // ==================== INICIALIZACIÓN ====================
    function iniciarAplicacion() {
        cargarDatosIniciales();
        verificarEstadoCaja();
        cargarConfiguracion();
        cargarPromociones();
        cargarClientesVenta();

        if (typeof Offline !== 'undefined') {
            Offline.iniciar();
            cargarCatalogoOffline();
        }

        cargarSolicitudes();
        iniciarSolicitudesRealtime();
        iniciarProductosRealtime();
        cargarAvisoStock();
        if (typeof setInterval === 'function') setInterval(cargarAvisoStock, 60000);
        if (typeof document !== 'undefined' && document.addEventListener) {
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) cargarAvisoStock();
            });
        }

        if (typeof window.addEventListener === 'function') {
            window.addEventListener('online', sincronizarTurnoLocal);
            window.addEventListener('offline-sincronizado', () => {
                cargarCatalogoOffline();
                cargarProductosAdmin();
                cargarAvisoStock();
            });
        }

        if (typeof navigator === 'undefined' || navigator.onLine) sincronizarTurnoLocal();

        try {
            if (typeof URLSearchParams === 'function' && typeof window !== 'undefined' && window.location) {
                const params = new URLSearchParams(window.location.search);

                if (params.get('tab') === 'compras' && window.usuarioActual) {
                    const rol = window.usuarioActual.rol;
                    const permisos = window.usuarioActual.permisos || {};
                    const puedeCompras = ['SUPER_ADMIN', 'ADMIN'].includes(rol) || permisos.compras === true;

                    if (puedeCompras) {
                        setTimeout(() => {
                            if (typeof window.abrirAdmin === 'function') {
                                window.abrirAdmin();
                                window.cambiarTab('tab-compras');
                            }
                        }, 300);
                    }

                    if (window.history && window.history.replaceState) {
                        window.history.replaceState(null, '', window.location.pathname);
                    }
                }
            }
        } catch (err) { /* entorno sin URL */ }
    }

    // Los datos se cargan cuando hay sesión iniciada (o modo sin conexión con usuario recordado)
    if (window.authListo && typeof window.authListo.then === 'function') {
        window.authListo.then(iniciarAplicacion);
    } else {
        iniciarAplicacion();
    }

    // Guarda el catálogo en el navegador para poder vender sin conexión
    async function cargarCatalogoOffline() {
        try {
            const { data } = await conTiempoLimite(
                supabaseClient
                    .from('productos')
                    .select(`*, categorias (nombre), proveedores (nombre), unidades_medida (abreviatura)`)
                    .order('nombre'),
                8000
            );

            if (data) await Offline.guardarProductos(data);
        } catch (err) {
            /* sin conexión: se usa lo que ya estuviera guardado */
        }

        try {
            const { data: subcategorias } = await supabaseClient.from('subcategorias').select('*').order('nombre');
            if (subcategorias) await Offline.guardarDatos('subcategorias', subcategorias);
        } catch (err) {
            /* sin conexión */
        }
    }

    // Subcategorías de una categoría (de la red o de la copia local)
    async function subcategoriasDe(categoriaId) {        if (!categoriaId) return [];

        try {
            const { data, error } = await supabaseClient
                .from('subcategorias')
                .select('*')
                .eq('categoria_id', categoriaId)
                .order('nombre');

            if (error) throw error;
            return data || [];
        } catch (err) {
            if (typeof Offline === 'undefined') return [];

            const guardadas = await Offline.obtenerDatos('subcategorias');
            return (guardadas || []).filter(sub => String(sub.categoria_id) === String(categoriaId));
        }
    }

    // Modal genérico para crear categorías, proveedores, ubicaciones...
    let crearRapidoCallback = null;

    window.abrirCrearRapido = function (titulo, campos, callback) {
        document.getElementById('crearRapidoTitulo').textContent = titulo;
        document.getElementById('crearRapidoCampos').innerHTML = campos.map(campo => `
            <div class="form-field mb-20">
                <label>${escaparTexto(campo.label)}</label>
                <input type="${campo.type || 'text'}"
                       data-campo="${campo.campo}"
                       placeholder="${escaparTexto(campo.placeholder || '')}"
                       value="${escaparTexto(campo.value || '')}">
            </div>
        `).join('');

        crearRapidoCallback = callback;
        document.getElementById('modalCrearRapido').classList.remove('hidden');

        setTimeout(() => {
            const primero = document.querySelector('#crearRapidoCampos input');
            if (primero) primero.focus();
        }, 60);
    };

    window.cerrarCrearRapido = function () {
        document.getElementById('modalCrearRapido').classList.add('hidden');
        crearRapidoCallback = null;
    };

    window.confirmarCrearRapido = async function () {
        if (!crearRapidoCallback) return;

        const valores = {};
        document.querySelectorAll('#crearRapidoCampos input').forEach(input => {
            valores[input.dataset.campo] = input.value.trim();
        });

        const resultado = await crearRapidoCallback(valores);
        if (resultado) cerrarCrearRapido();
    };

    // Crear categoría sin salir del formulario de producto
    window.agregarCategoriaRapida = function (selectId, subSelectId) {
        abrirCrearRapido('Nueva categoría', [
            { campo: 'nombre', label: 'Nombre de la categoría', placeholder: 'Ej: Bebidas' }
        ], async (valores) => {
            if (!valores.nombre) {
                mostrarNotificacion('Escribe el nombre de la categoría', 'error');
                return false;
            }

            try {
                const { data, error } = await supabaseClient
                    .from('categorias')
                    .insert([{ nombre: valores.nombre }])
                    .select('*')
                    .single();

                if (error) throw error;

                listaCategorias.push(data);
                listaCategorias.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));

                ['newCategoria', 'prodCategoria'].forEach(id => {
                    const select = document.getElementById(id);
                    if (!select) return;

                    const elegido = id === selectId ? String(data.id) : select.value;
                    select.innerHTML = '<option value="">—</option>' +
                        listaCategorias.map(c => `<option value="${c.id}">${escaparTexto(c.nombre)}</option>`).join('');
                    select.value = elegido;
                });

                if (subSelectId && document.getElementById(subSelectId)) {
                    await cargarSubcategoriasEdicion(data.id, null);
                }

                mostrarNotificacion('Categoría creada', 'success');
                return true;
            } catch (err) {
                mostrarNotificacion('No se pudo crear: ' + (err.message || 'error'), 'error');
                return false;
            }
        });
    };

    // Crear proveedor sin salir del formulario de producto
    window.agregarProveedorRapido = function (selectId) {
        abrirCrearRapido('Nuevo proveedor', [
            { campo: 'nombre', label: 'Nombre o razón social', placeholder: 'Ej: Distribuidora X' },
            { campo: 'documento', label: 'Documento / RUC', placeholder: 'Ej: 12345678' }
        ], async (valores) => {
            if (!valores.nombre) {
                mostrarNotificacion('Escribe el nombre del proveedor', 'error');
                return false;
            }

            if (!valores.documento) {
                mostrarNotificacion('El documento es obligatorio para el proveedor', 'error');
                return false;
            }

            try {
                const { data, error } = await supabaseClient
                    .from('proveedores')
                    .insert([{
                        nombre: valores.nombre,
                        numero_documento: valores.documento,
                        telefono: '',
                        contacto: ''
                    }])
                    .select('*')
                    .single();

                if (error) throw error;

                listaProveedores.push(data);
                listaProveedores.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));

                ['newProveedor', 'prodProveedor'].forEach(id => {
                    const select = document.getElementById(id);
                    if (!select) return;

                    const elegido = id === selectId ? String(data.id) : select.value;
                    select.innerHTML = '<option value="">—</option>' +
                        listaProveedores.map(p => `<option value="${p.id}">${escaparTexto(p.nombre)}</option>`).join('');
                    select.value = elegido;
                });

                mostrarNotificacion('Proveedor creado', 'success');
                return true;
            } catch (err) {
                mostrarNotificacion('No se pudo crear el proveedor: ' + (err.message || 'error'), 'error');
                return false;
            }
        });
    };

    // Crear ubicación sin salir del formulario de producto
    window.agregarUbicacionRapida = function (selectId) {
        abrirCrearRapido('Nueva ubicación', [
            { campo: 'nombre', label: 'Nombre de la ubicación', placeholder: 'Ej: Almacén 2' }
        ], async (valores) => {
            if (!valores.nombre) {
                mostrarNotificacion('Escribe el nombre de la ubicación', 'error');
                return false;
            }

            try {
                const { data, error } = await supabaseClient
                    .from('ubicaciones')
                    .insert([{ nombre: valores.nombre }])
                    .select('*')
                    .single();

                if (error) throw error;

                listaUbicaciones.push(data);
                listaUbicaciones.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));

                ['newUbicacion', 'prodUbicacion'].forEach(id => {
                    const select = document.getElementById(id);
                    if (!select) return;

                    const elegido = id === selectId ? String(data.id) : select.value;
                    select.innerHTML = '<option value="">—</option>' +
                        listaUbicaciones.map(u => `<option value="${u.id}">${escaparTexto(u.nombre)}</option>`).join('');
                    select.value = elegido;
                });

                mostrarNotificacion('Ubicación creada', 'success');
                return true;
            } catch (err) {
                mostrarNotificacion('No se pudo crear la ubicación: ' + (err.message || 'error'), 'error');
                return false;
            }
        });
    };

    // Crear subcategoría sin salir del formulario de producto
    window.agregarSubcategoriaRapida = function (categoriaSelectId, subSelectId) {
        const selectCategoria = document.getElementById(categoriaSelectId);
        const categoriaId = selectCategoria ? selectCategoria.value : '';

        if (!categoriaId) {
            return mostrarNotificacion('Elige una categoría primero', 'error');
        }

        abrirCrearRapido('Nueva subcategoría', [
            { campo: 'nombre', label: 'Nombre de la subcategoría', placeholder: 'Ej: Aguas' }
        ], async (valores) => {
            if (!valores.nombre) {
                mostrarNotificacion('Escribe el nombre de la subcategoría', 'error');
                return false;
            }

            try {
                const { data, error } = await supabaseClient
                    .from('subcategorias')
                    .insert([{ nombre: valores.nombre, categoria_id: categoriaId }])
                    .select('*')
                    .single();

                if (error) throw error;

                if (subSelectId === 'prodSubcategoria') {
                    await cargarSubcategoriasEdicion(categoriaId, data.id);
                } else {
                    const subs = await subcategoriasDe(categoriaId);
                    const select = document.getElementById(subSelectId);

                    if (select) {
                        select.innerHTML = '<option value="">—</option>' +
                            subs.map(s => `<option value="${s.id}">${escaparTexto(s.nombre)}</option>`).join('');
                        select.value = String(data.id);
                    }
                }

                mostrarNotificacion('Subcategoría creada', 'success');
                return true;
            } catch (err) {
                mostrarNotificacion('No se pudo crear: ' + (err.message || 'error'), 'error');
                return false;
            }
        });
    };

    // Datos del negocio para el ticket (se guardan en smartpos_config)
    const NEGOCIO = { nombre: 'SmartPOS', documento: '', direccion: '', telefono: '', logo: '' };
    window.SMARTPOS_NEGOCIO = NEGOCIO;

    // IVA y datos del negocio guardados en la base (editables desde Ajustes)
    async function cargarConfiguracion() {
        try {
            const { data, error } = await supabaseClient
                .from('smartpos_config')
                .select('*');

            if (error || !data) return;

            const valores = {};
            data.forEach(fila => { valores[fila.clave] = fila.valor; });

            const rate = parseFloat(valores.iva_rate);
            if (!isNaN(rate) && rate >= 0 && rate <= 1) {
                IVA_RATE = rate;
                if (typeof SMARTPOS_CONFIG !== 'undefined') SMARTPOS_CONFIG.IVA_RATE = rate;

                const input = document.getElementById('ivaPorcentaje');
                if (input) input.value = String(Number((rate * 100).toFixed(2)));
            }

            NEGOCIO.nombre = valores.negocio_nombre || 'SmartPOS';
            NEGOCIO.documento = valores.negocio_documento || '';
            NEGOCIO.direccion = valores.negocio_direccion || '';
            NEGOCIO.telefono = valores.negocio_telefono || '';
            NEGOCIO.logo = valores.negocio_logo || '';

            cachearLogo(NEGOCIO.logo);
            llenarFormularioNegocio();
            if (todosLosProductos.length) filtrarProductos();
        } catch (err) {
            console.warn('No se pudo cargar la configuración:', err);
        }
    }

    function leerArchivoComoDataUrl(archivo) {
        return new Promise((resolver) => {
            const lector = new FileReader();
            lector.onload = () => resolver(lector.result);
            lector.onerror = () => resolver(null);
            lector.readAsDataURL(archivo);
        });
    }

    // Guarda una copia del logo en el navegador para que el ticket lo muestre sin internet
    async function cachearLogo(url) {
        if (!url) return;

        try {
            const guardadaUrl = localStorage.getItem('smartpos_logo_url');
            if (guardadaUrl === url && localStorage.getItem('smartpos_logo')) return;

            const respuesta = await fetch(url);
            const blob = await respuesta.blob();
            const lector = new FileReader();

            lector.onload = () => {
                try {
                    localStorage.setItem('smartpos_logo', lector.result);
                    localStorage.setItem('smartpos_logo_url', url);
                } catch (err) { /* sin espacio */ }
            };

            lector.readAsDataURL(blob);
        } catch (err) {
            /* sin conexión: se usará la copia que ya hubiera */
        }
    }

    function llenarFormularioNegocio() {
        const campos = {
            negocioNombre: NEGOCIO.nombre,
            negocioDocumento: NEGOCIO.documento,
            negocioDireccion: NEGOCIO.direccion,
            negocioTelefono: NEGOCIO.telefono
        };

        Object.keys(campos).forEach(id => {
            const campo = document.getElementById(id);
            if (campo) campo.value = campos[id] || '';
        });
    }

    window.guardarNegocio = async function () {
        const nombre = document.getElementById('negocioNombre').value.trim() || 'SmartPOS';
        const documento = document.getElementById('negocioDocumento').value.trim();
        const direccion = document.getElementById('negocioDireccion').value.trim();
        const telefono = document.getElementById('negocioTelefono').value.trim();
        const archivo = document.getElementById('negocioLogo').files[0];

        try {
            let logo = NEGOCIO.logo || '';

            if (archivo) {
                const extension = archivo.name.split('.').pop();
                const nombreArchivo = `logo-${Date.now()}.${extension}`;

                const { error: errorSubida } = await supabaseClient.storage
                    .from('productos-imagenes')
                    .upload(nombreArchivo, archivo);
                if (errorSubida) throw errorSubida;

                const { data: url } = supabaseClient.storage
                    .from('productos-imagenes')
                    .getPublicUrl(nombreArchivo);
                logo = url.publicUrl;

                const dataUrl = await leerArchivoComoDataUrl(archivo);
                if (dataUrl) {
                    try {
                        localStorage.setItem('smartpos_logo', dataUrl);
                        localStorage.setItem('smartpos_logo_url', logo);
                    } catch (err) { /* sin espacio */ }
                }
            }

            const filas = [
                { clave: 'negocio_nombre', valor: nombre },
                { clave: 'negocio_documento', valor: documento },
                { clave: 'negocio_direccion', valor: direccion },
                { clave: 'negocio_telefono', valor: telefono },
                { clave: 'negocio_logo', valor: logo }
            ];

            const { error } = await supabaseClient
                .from('smartpos_config')
                .upsert(filas, { onConflict: 'clave' });
            if (error) throw error;

            NEGOCIO.nombre = nombre;
            NEGOCIO.documento = documento;
            NEGOCIO.direccion = direccion;
            NEGOCIO.telefono = telefono;
            NEGOCIO.logo = logo;

            const inputLogo = document.getElementById('negocioLogo');
            if (inputLogo) inputLogo.value = '';

            mostrarNotificacion('Datos del negocio guardados', 'success');
        } catch (err) {
            mostrarNotificacion('No se pudo guardar. ' + mensajeError(err), 'error');
        }
    };

    window.guardarIva = async function () {
        const valor = parseFloat(document.getElementById('ivaPorcentaje').value);

        if (isNaN(valor) || valor < 0 || valor > 100) {
            return mostrarNotificacion('Escribe un porcentaje entre 0 y 100', 'error');
        }

        const { error } = await supabaseClient
            .from('smartpos_config')
            .upsert({ clave: 'iva_rate', valor: String(valor / 100) }, { onConflict: 'clave' });

        if (error) return mostrarNotificacion('No se pudo guardar el IVA. ' + mensajeError(error), 'error');

        IVA_RATE = valor / 100;
        if (typeof SMARTPOS_CONFIG !== 'undefined') SMARTPOS_CONFIG.IVA_RATE = IVA_RATE;

        actualizarTotales();
        if (todosLosProductos.length) filtrarProductos();
        mostrarNotificacion(`IVA guardado: ${valor}%`, 'success');
    };

    // ==================== PROMOCIONES ====================
    function hoyYmd() {
        const hoy = new Date();
        return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    }

    async function cargarPromociones() {
        try {
            const { data, error } = await supabaseClient
                .from('promociones')
                .select('*')
                .order('created_at', { ascending: false });

            if (error) throw error;

            listaPromociones = data || [];
            if (typeof Offline !== 'undefined') Offline.guardarDatos('promociones', listaPromociones);
        } catch (err) {
            if (typeof Offline !== 'undefined') {
                const guardadas = await Offline.obtenerDatos('promociones');
                if (guardadas) listaPromociones = guardadas;
            }
        }
    }

    function promoVigente(productoId) {
        const hoy = hoyYmd();

        const vigentes = (listaPromociones || []).filter(promo => {
            if (promo.activa === false) return false;
            if (promo.fecha_inicio && String(promo.fecha_inicio) > hoy) return false;
            if (promo.fecha_fin && String(promo.fecha_fin) < hoy) return false;
            return promo.producto_id == null || Number(promo.producto_id) === Number(productoId);
        });

        if (vigentes.length === 0) return null;

        vigentes.sort((a, b) => {
            const especificoA = a.producto_id != null ? 1 : 0;
            const especificoB = b.producto_id != null ? 1 : 0;
            return (especificoB - especificoA) || (Number(b.descuento) - Number(a.descuento));
        });

        return vigentes[0];
    }

    // En las promos de porcentaje el precio ya viene rebajado; en las NXM se
    // calcula el total de la línea según cuántas unidades se lleven.
    function totalLinea(item) {
        if (item.promo_tipo === 'NXM' && Number(item.lleva) >= 2 && Number(item.paga) >= 1 && Number(item.paga) < Number(item.lleva)) {
            const lleva = Number(item.lleva);
            const paga = Number(item.paga);
            const grupos = Math.floor(item.cantidad / lleva);
            const sueltas = item.cantidad % lleva;
            return (grupos * paga + sueltas) * item.precio;
        }
        return item.precio * item.cantidad;
    }

    function etiquetaPromo(item) {
        if (!item.promo_tipo) return '';
        if (item.promo_tipo === 'NXM') {
            return item.cantidad >= Number(item.lleva)
                ? ` <span class="badge-promo">${item.lleva}x${item.paga}</span>`
                : '';
        }
        return ` <span class="badge-promo">-${item.descuento}%</span>`;
    }

    function fechaCorta(valor) {
        if (!valor) return '-';
        const fecha = new Date(String(valor) + 'T00:00:00');
        return isNaN(fecha.getTime()) ? String(valor) : fecha.toLocaleDateString();
    }

    function renderPromos() {
        const tbody = document.getElementById('promoTableBody');
        if (!tbody) return;

        const hoy = hoyYmd();

        if (!listaPromociones.length) {
            tbody.innerHTML = '<tr><td colspan="7" class="empty">No hay promociones</td></tr>';
            return;
        }

        tbody.innerHTML = listaPromociones.map(promo => {
            const producto = promo.producto_id
                ? ((todosLosProductos.find(p => p.id === promo.producto_id) || {}).nombre || 'Producto')
                : 'Todos los productos';

            const programada = promo.fecha_inicio && String(promo.fecha_inicio) > hoy;
            const vencida = promo.fecha_fin && String(promo.fecha_fin) < hoy;

            const estado = promo.activa === false
                ? '<span class="badge-estado badge-anulada">Pausada</span>'
                : (programada
                    ? '<span class="badge-estado badge-devuelta">Programada</span>'
                    : (vencida
                        ? '<span class="badge-estado badge-anulada">Vencida</span>'
                        : '<span class="badge-estado badge-emitida">Activa</span>'));

            return `<tr>
                <td>${escaparTexto(promo.nombre)}</td>
                <td>${escaparTexto(producto)}</td>
                <td class="td-num">${promo.tipo === 'NXM' ? `${promo.lleva}x${promo.paga}` : `${Number(promo.descuento)}%`}</td>
                <td>${fechaCorta(promo.fecha_inicio)}</td>
                <td>${fechaCorta(promo.fecha_fin)}</td>
                <td>${estado}</td>
                <td class="td-acciones">
                    <button class="btn-icon btn-ver" title="Editar" onclick="editarPromo(${promo.id})">✏️</button>
                    <button class="btn-icon btn-ver" title="${promo.activa === false ? 'Activar' : 'Pausar'}" onclick="alternarPromo(${promo.id})">${promo.activa === false ? '▶️' : '⏸️'}</button>
                    <button class="btn-icon btn-danger" title="Eliminar" onclick="eliminarPromo(${promo.id})">🗑️</button>
                </td>
            </tr>`;
        }).join('');
    }

    async function cargarPromos() {
        await cargarPromociones();

        const select = document.getElementById('promoProducto');
        if (select) {
            select.innerHTML = '<option value="">Todos los productos</option>' +
                todosLosProductos.map(p => `<option value="${p.id}">${escaparTexto(p.nombre)}</option>`).join('');
        }

        renderPromos();
    }

    window.cambiarTipoPromo = function (tipo) {
        const esNxm = tipo === 'NXM';
        document.getElementById('promoDescuentoCampo').classList.toggle('hidden', esNxm);
        document.getElementById('promoNxmCampo').classList.toggle('hidden', !esNxm);
    };

    window.editarPromo = function (id) {
        const promo = listaPromociones.find(p => p.id === id);
        if (!promo) return mostrarNotificacion('No se encontró la promoción', 'error');

        promocionEditando = promo;
        const tipo = promo.tipo || 'PORCENTAJE';

        document.getElementById('promoFormTitulo').textContent = 'Editar promoción';
        document.getElementById('promoNombre').value = promo.nombre || '';
        document.getElementById('promoProducto').value = promo.producto_id || '';
        document.getElementById('promoTipo').value = tipo;
        cambiarTipoPromo(tipo);
        document.getElementById('promoDescuento').value = tipo === 'NXM' ? '' : Number(promo.descuento);
        document.getElementById('promoLleva').value = promo.lleva || '';
        document.getElementById('promoPaga').value = promo.paga || '';
        document.getElementById('promoDesde').value = promo.fecha_inicio || '';
        document.getElementById('promoHasta').value = promo.fecha_fin || '';

        document.getElementById('btnGuardarPromo').textContent = 'Guardar cambios';
        document.getElementById('btnCancelarPromo').classList.remove('hidden');
        document.getElementById('promoFormTitulo').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    function resetFormPromo() {
        promocionEditando = null;

        ['promoNombre', 'promoDescuento', 'promoDesde', 'promoHasta', 'promoLleva', 'promoPaga'].forEach(id => {
            const campo = document.getElementById(id);
            if (campo) campo.value = '';
        });

        const producto = document.getElementById('promoProducto');
        if (producto) producto.value = '';

        const tipo = document.getElementById('promoTipo');
        if (tipo) tipo.value = 'PORCENTAJE';
        cambiarTipoPromo('PORCENTAJE');

        const titulo = document.getElementById('promoFormTitulo');
        if (titulo) titulo.textContent = 'Nueva promoción';

        const boton = document.getElementById('btnGuardarPromo');
        if (boton) boton.textContent = '+ Añadir promoción';

        const cancelar = document.getElementById('btnCancelarPromo');
        if (cancelar) cancelar.classList.add('hidden');
    }

    window.cancelarEdicionPromo = function () {
        resetFormPromo();
    };

    window.guardarPromo = async function () {
        const nombre = document.getElementById('promoNombre').value.trim();
        const producto_id = document.getElementById('promoProducto').value || null;
        const tipo = document.getElementById('promoTipo').value || 'PORCENTAJE';
        const fecha_inicio = document.getElementById('promoDesde').value || null;
        const fecha_fin = document.getElementById('promoHasta').value || null;

        if (!nombre) return mostrarNotificacion('Escribe un nombre para la promoción', 'error');
        if (fecha_inicio && fecha_fin && fecha_fin < fecha_inicio) return mostrarNotificacion('La fecha final no puede ser anterior a la inicial', 'error');

        let descuento;
        let lleva = null;
        let paga = null;

        if (tipo === 'NXM') {
            lleva = parseInt(document.getElementById('promoLleva').value);
            paga = parseInt(document.getElementById('promoPaga').value);

            if (isNaN(lleva) || isNaN(paga) || lleva < 2 || paga < 1 || paga >= lleva) {
                return mostrarNotificacion('Escribe por ejemplo: lleva 2, paga 1', 'error');
            }

            descuento = Number(((1 - paga / lleva) * 100).toFixed(2));
        } else {
            descuento = parseFloat(document.getElementById('promoDescuento').value);
            if (isNaN(descuento) || descuento <= 0 || descuento > 100) {
                return mostrarNotificacion('El descuento debe estar entre 1 y 100', 'error');
            }
        }

        const datos = { nombre, producto_id, descuento, fecha_inicio, fecha_fin, tipo, lleva, paga };
        const editando = !!promocionEditando;

        let error;
        if (editando) {
            ({ error } = await supabaseClient.from('promociones').update(datos).eq('id', promocionEditando.id));
        } else {
            ({ error } = await supabaseClient.from('promociones').insert([{ ...datos, activa: true }]));
        }

        if (error) return mostrarNotificacion('No se pudo guardar. ' + mensajeError(error), 'error');

        resetFormPromo();
        mostrarNotificacion(editando ? 'Promoción actualizada' : 'Promoción creada', 'success');
        await cargarPromos();
        renderCarrito();
    };

    window.alternarPromo = async function (id) {
        const promo = listaPromociones.find(p => p.id === id);
        if (!promo) return;

        const { error } = await supabaseClient
            .from('promociones')
            .update({ activa: promo.activa === false })
            .eq('id', id);

        if (error) return mostrarNotificacion('No se pudo cambiar. ' + mensajeError(error), 'error');

        await cargarPromos();
        renderCarrito();
    };

    window.eliminarPromo = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar promoción',
            mensaje: 'La promoción dejará de aplicarse en el POS.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('promociones', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');

        mostrarNotificacion('Promoción eliminada', 'success');
        await cargarPromos();
        renderCarrito();
    };

    async function cargarDatosIniciales() {
        try {
            const [resCat, resProv, resUbi, resUMed, resTipoDoc] = await conTiempoLimite(
                Promise.all([
                    supabaseClient.from('categorias').select('*').order('nombre'),
                    supabaseClient.from('proveedores').select('*').order('nombre'),
                    supabaseClient.from('ubicaciones').select('*').order('nombre'),
                    supabaseClient.from('unidades_medida').select('*').order('nombre'),
                    supabaseClient.from('tipos_documento').select('*').order('abreviatura')
                ]),
                8000
            );

            if (resCat.error) throw resCat.error;

            listaCategorias = resCat.data || [];
            listaProveedores = resProv.data || [];
            listaUbicaciones = resUbi.data || [];
            listaUMedidas = resUMed.data || [];
            listaTiposDoc = resTipoDoc.data || [];

            if (typeof Offline !== 'undefined') {
                await Offline.guardarDatos('catalogos', {
                    categorias: listaCategorias,
                    proveedores: listaProveedores,
                    ubicaciones: listaUbicaciones,
                    unidades: listaUMedidas,
                    tipos: listaTiposDoc
                });
            }
        } catch (err) {
            if (typeof Offline !== 'undefined') {
                const cache = await Offline.obtenerDatos('catalogos');
                if (cache) {
                    listaCategorias = cache.categorias || [];
                    listaProveedores = cache.proveedores || [];
                    listaUbicaciones = cache.ubicaciones || [];
                    listaUMedidas = cache.unidades || [];
                    listaTiposDoc = cache.tipos || [];
                }
            }
        }

        llenarSelectsFormulario();
    }

    function llenarSelectsFormulario() {
        const selProv = document.getElementById('newProveedor'); 
        if (selProv) selProv.innerHTML = '<option value="">Seleccione...</option>' + listaProveedores.map(p => `<option value="${p.id}">${p.nombre}</option>`).join('');
        
        const selCat = document.getElementById('newCategoria'); 
        if (selCat) selCat.innerHTML = '<option value="">Seleccione...</option>' + listaCategorias.map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
        
        const selUbi = document.getElementById('newUbicacion'); 
        if (selUbi) selUbi.innerHTML = '<option value="">Seleccione...</option>' + listaUbicaciones.map(u => `<option value="${u.id}">${u.nombre}</option>`).join('');
        
        const selUMed = document.getElementById('newMedidaSelect'); 
        if (selUMed) selUMed.innerHTML = '<option value="">Seleccione...</option>' + listaUMedidas.map(u => `<option value="${u.id}">${u.abreviatura} (${u.nombre})</option>`).join('');
        
        const optsTipoDoc = '<option value="">Tipo...</option>' + listaTiposDoc.map(t => `<option value="${t.id}">${t.abreviatura}</option>`).join('');
        const selCliTipo = document.getElementById('cliTipoDoc'); if (selCliTipo) selCliTipo.innerHTML = optsTipoDoc;
        const selProvTipo = document.getElementById('provTipoDoc'); if (selProvTipo) selProvTipo.innerHTML = optsTipoDoc;
    }

    const selCatProducto = document.getElementById('newCategoria');
    if (selCatProducto) {
        selCatProducto.addEventListener('change', async (e) => {
            const catId = e.target.value;
            const selSubCat = document.getElementById('newSubcategoria');
            selSubCat.innerHTML = '<option value="">Seleccione...</option>';
            if (!catId) return;
            const subs = await subcategoriasDe(catId);
            selSubCat.innerHTML += subs.map(s => `<option value="${s.id}">${s.nombre}</option>`).join('');
        });
    }

    // ==================== LÓGICA DE CAJA Y TURNOS ====================
    function pintarEstadoCaja(abierta) {
        const btn = document.getElementById('btnCaja');
        if (!btn) return;

        if (abierta) {
            btn.textContent = '🔴 Cerrar Caja';
            btn.className = 'btn btn-danger';
            btn.onclick = abrirModalCerrarCaja;
            document.getElementById('btnCobrar').disabled = false;
        } else {
            btn.textContent = '🟢 Abrir Caja';
            btn.className = 'btn btn-success';
            btn.onclick = abrirModalAbrirCaja;
            document.getElementById('btnCobrar').disabled = true;
        }
    }

    async function verificarEstadoCaja() {
        const hayStorage = typeof localStorage !== 'undefined';

        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && hayStorage) {
            const guardado = localStorage.getItem('smartpos_turno_local');

            if (guardado) {
                try {
                    turnoActual = JSON.parse(guardado);
                    pintarEstadoCaja(true);
                    return;
                } catch (err) { /* local inválido */ }
            }
        }

        let data = null;

        try {
            const respuesta = await conTiempoLimite(
                supabaseClient.from('turnos')
                    .select('*')
                    .eq('estado', 'ABIERTO')
                    .order('fecha_apertura', { ascending: false })
                    .limit(1),
                5000
            );

            if (respuesta.error) throw respuesta.error;

            data = respuesta.data;
            if (hayStorage) localStorage.setItem('smartpos_turno', JSON.stringify(data && data[0] ? data[0] : null));
        } catch (err) {
            try {
                const guardado = hayStorage ? localStorage.getItem('smartpos_turno') : null;
                const turno = guardado ? JSON.parse(guardado) : null;
                data = turno ? [turno] : [];
            } catch (errorLectura) {
                data = [];
            }

            if (!data.length) {
                const local = hayStorage ? localStorage.getItem('smartpos_turno_local') : null;
                if (local) {
                    try { data = [JSON.parse(local)]; } catch (errLocal) { data = []; }
                }
            }
        }

        if (data && data.length > 0) {
            turnoActual = data[0];
            pintarEstadoCaja(true);
        } else {
            turnoActual = null;
            pintarEstadoCaja(false);
        }
    }

    // Si se abrió caja sin conexión, se envía al volver internet
    async function sincronizarTurnoLocal() {
        if (typeof localStorage === 'undefined') return;

        const guardado = localStorage.getItem('smartpos_turno_local');
        if (!guardado || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;

        // Si ya hay un turno real abierto, no se duplica
        if (turnoActual && !turnoActual.local) {
            localStorage.removeItem('smartpos_turno_local');
            return;
        }

        try {
            const local = JSON.parse(guardado);

            const { data, error } = await supabaseClient.from('turnos').insert([{
                usuario: local.usuario,
                monto_inicial: local.monto_inicial,
                estado: 'ABIERTO'
            }]).select('*').single();

            if (error) throw error;

            localStorage.removeItem('smartpos_turno_local');
            turnoActual = data;
            pintarEstadoCaja(true);
            mostrarNotificacion('Caja sincronizada', 'success');
        } catch (err) {
            /* se reintentará al volver a conectar */
        }
    }

    window.abrirModalAbrirCaja = function() {
        document.getElementById('modalCaja').classList.remove('hidden');
        document.getElementById('cajaModalTitle').textContent = 'Abrir Caja';
        document.getElementById('cajaModalLabel').textContent = 'Dinero inicial (para cambio)';
        document.getElementById('cajaMonto').value = '';
        document.getElementById('cajaNotas').value = '';
        document.getElementById('cajaResultado').classList.add('hidden');
        document.getElementById('btnConfirmarCaja').onclick = confirmarAbrirCaja;
    };

    window.abrirModalCerrarCaja = async function() {
        if (!turnoActual) return;

        const montoInicial = Number(turnoActual.monto_inicial) || 0;
        const modal = document.getElementById('modalCaja');
        const resDiv = document.getElementById('cajaResultado');

        document.getElementById('cajaModalTitle').textContent = 'Cerrar Caja';
        document.getElementById('cajaModalLabel').textContent = 'Dinero contado en caja';
        document.getElementById('cajaMonto').value = '';
        document.getElementById('cajaNotas').value = '';

        resDiv.classList.remove('hidden');
        resDiv.innerHTML = `<p><b>Dinero inicial:</b> $${montoInicial.toFixed(2)}</p><p style="color:#64748b;">Calculando ventas...</p>`;
        document.getElementById('btnConfirmarCaja').onclick = () => confirmarCerrarCaja(montoInicial);
        modal.classList.remove('hidden');

        let respuesta = { data: [] };

        try {
            respuesta = await conTiempoLimite(
                supabaseClient.from('ventas')
                    .select('total, estado, metodo_pago')
                    .gte('created_at', turnoActual.fecha_apertura),
                5000
            );

            if (respuesta.error) {
                respuesta = await conTiempoLimite(
                    supabaseClient.from('ventas').select('total, estado').gte('created_at', turnoActual.fecha_apertura),
                    5000
                );
            }
            if (respuesta.error) {
                respuesta = await conTiempoLimite(
                    supabaseClient.from('ventas').select('total').gte('created_at', turnoActual.fecha_apertura),
                    5000
                );
            }
        } catch (err) {
            respuesta = { data: [] };
        }

        const ventasValidas = (respuesta.data || [])
            .filter(v => String(v.estado || '').toUpperCase() !== 'ANULADA');
        const esEfectivo = v => !v.metodo_pago || v.metodo_pago === 'EFECTIVO';

        const totalEfectivo = ventasValidas.filter(esEfectivo)
            .reduce((suma, v) => suma + Number(v.total || 0), 0);
        const totalOtros = ventasValidas.filter(v => !esEfectivo(v))
            .reduce((suma, v) => suma + Number(v.total || 0), 0);

        const montoSistema = montoInicial + totalEfectivo;

        resDiv.innerHTML = `<p><b>Dinero inicial:</b> $${montoInicial.toFixed(2)}</p>
                            <p><b>Ventas en efectivo:</b> $${totalEfectivo.toFixed(2)}</p>
                            ${totalOtros > 0 ? `<p><b>Tarjeta / transferencia:</b> $${totalOtros.toFixed(2)}</p>` : ''}
                            <p style="border-top:1px solid #ccc; padding-top:5px; margin-top:5px;"><b>Debería haber en caja:</b> $${montoSistema.toFixed(2)}</p>`;

        document.getElementById('btnConfirmarCaja').onclick = () => confirmarCerrarCaja(montoSistema);
    };

    window.cerrarModalCaja = function() {
        document.getElementById('modalCaja').classList.add('hidden');
    };

    function abrirCajaLocal(monto) {
        turnoActual = {
            id: 'local-' + Date.now(),
            usuario: nombreUsuario(),
            monto_inicial: monto,
            estado: 'ABIERTO',
            fecha_apertura: new Date().toISOString(),
            local: true
        };

        localStorage.setItem('smartpos_turno_local', JSON.stringify(turnoActual));
        pintarEstadoCaja(true);
        cerrarModalCaja();
        mostrarNotificacion('Caja abierta sin conexión. Se sincronizará al volver internet.', 'success');
    }

    async function confirmarAbrirCaja() {
        const monto = numeroEscrito(document.getElementById('cajaMonto').value);

        if ((typeof navigator !== 'undefined' && navigator.onLine === false)) {
            abrirCajaLocal(monto);
            return;
        }

        try {
            const { error } = await conTiempoLimite(
                supabaseClient.from('turnos').insert([{
                    usuario: nombreUsuario(), monto_inicial: monto, estado: 'ABIERTO'
                }]),
                8000
            );

            if (error) {
                if (/fetch|network|load failed|tardó|timeout|conexión/i.test(String(error.message || ''))) {
                    abrirCajaLocal(monto);
                    return;
                }

                return mostrarNotificacion('No se pudo abrir la caja. ' + mensajeError(error), 'error');
            }

            mostrarNotificacion('Caja abierta con $' + monto.toFixed(2), 'success');
            cerrarModalCaja();
            verificarEstadoCaja();
        } catch (err) {
            // Sin respuesta del servidor: se abre en local
            abrirCajaLocal(monto);
        }
    }

    async function confirmarCerrarCaja(montoSistema) {
        const contado = numeroEscrito(document.getElementById('cajaMonto').value);
        const diferencia = contado - montoSistema;

        const cerrarLocal = async () => {
            if (turnoActual && !turnoActual.local && typeof Offline !== 'undefined') {
                await Offline.encolarOperacion({
                    tipo: 'CERRAR_CAJA',
                    turno_id: turnoActual.id,
                    monto_sistema: montoSistema,
                    monto_contado: contado,
                    diferencia
                });
            }

            localStorage.removeItem('smartpos_turno_local');
            turnoActual = null;
            cerrarModalCaja();
            pintarEstadoCaja(false);
            mostrarNotificacion('Caja cerrada sin conexión. Se sincronizará.', 'success');
        };

        if (turnoActual && turnoActual.local) {
            localStorage.removeItem('smartpos_turno_local');
            turnoActual = null;
            cerrarModalCaja();
            pintarEstadoCaja(false);
            mostrarNotificacion('Caja cerrada sin conexión', 'success');
            return;
        }

        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && typeof Offline !== 'undefined') {
            return cerrarLocal();
        }

        try {
            const { error } = await conTiempoLimite(
                supabaseClient.from('turnos').update({
                    monto_sistema: montoSistema,
                    monto_contado: contado,
                    diferencia: diferencia,
                    fecha_cierre: new Date().toISOString(),
                    estado: 'CERRADO'
                }).eq('id', turnoActual.id),
                8000
            );

            if (error) throw error;
        } catch (err) {
            const texto = String((err && err.message) || '');

            if (typeof Offline !== 'undefined' && /failed to fetch|network|load failed|tardó|timeout|fetch|conexión/i.test(texto)) {
                return cerrarLocal();
            }

            return mostrarNotificacion('No se pudo cerrar la caja. ' + mensajeError(err), 'error');
        }

        const msj = diferencia === 0
            ? 'La caja cuadra perfecto'
            : (diferencia > 0 ? `Sobran $${Math.abs(diferencia).toFixed(2)}` : `Faltan $${Math.abs(diferencia).toFixed(2)}`);
        mostrarNotificacion(msj, diferencia === 0 ? 'success' : 'error');

        cerrarModalCaja();
        verificarEstadoCaja();
    }

    // ==================== VISTAS ====================
    window.cambiarTab = function(tabId) {
        document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
        document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
        document.getElementById(tabId).classList.add('active');
        document.querySelector(`.tab-btn[data-tab="${tabId}"]`).classList.add('active');
        if (tabId === 'tab-clientes') cargarClientes();
        if (tabId === 'tab-proveedores') cargarProveedores();
        if (tabId === 'tab-ajustes') cargarAjustes(); 
        if (tabId === 'tab-ventas' && typeof window.cargarVentas === 'function') window.cargarVentas();
        if (tabId === 'tab-promos') cargarPromos();
        if (tabId === 'tab-compras') cargarCompras();
        if (tabId === 'tab-usuarios') cargarUsuarios();
    };

    window.abrirAdmin = function() { document.getElementById('pos-view').classList.add('hidden'); document.getElementById('admin-view').classList.remove('hidden'); cargarProductosAdmin(); };
    window.cerrarAdmin = function() { document.getElementById('admin-view').classList.add('hidden'); document.getElementById('pos-view').classList.remove('hidden'); limpiarFormularios(); };

    function limpiarFormularios() {
        document.querySelectorAll('input').forEach(input => { if(input.type !== 'file' && input.type !== 'checkbox') input.value = ''; });
        document.querySelectorAll('select').forEach(select => select.value = '');
        const chkIva = document.getElementById('newAplicaIva'); if(chkIva) chkIva.checked = true;
    }

    // ==================== CARRITO ====================
    if (inputCode) inputCode.addEventListener('keydown', function(e) { if (e.key === 'Enter') agregarProducto(); });

    window.agregarProducto = async function() {
        if (!turnoActual) return mostrarNotificacion('Debes abrir la caja primero', 'error');
        
        const codigo = inputCode.value.trim(); if (!codigo) return;

        let producto = null;

        try {
            const { data, error } = await conTiempoLimite(
                supabaseClient.from('productos').select('*').eq('codigo', codigo).limit(1),
                6000
            );
            if (!error && data && data.length) producto = data[0];
        } catch (err) {
            /* sin conexión: se busca en la copia local */
        }

        if (!producto && typeof Offline !== 'undefined') producto = await Offline.productoPorCodigo(codigo);

        if (!producto) { inputCode.classList.add('input-error'); setTimeout(() => inputCode.classList.remove('input-error'), 800); inputCode.value = ''; return; }

        if (producto.pendiente_sync || Number(producto.id) < 0) {
            inputCode.classList.add('input-error');
            setTimeout(() => inputCode.classList.remove('input-error'), 800);
            inputCode.value = '';
            return mostrarNotificacion('Este producto estará disponible al sincronizar', 'error');
        }
        if (producto.activo === false) {
            inputCode.classList.add('input-error');
            setTimeout(() => inputCode.classList.remove('input-error'), 800);
            inputCode.value = '';
            return mostrarNotificacion('Ese producto no está disponible', 'error');
        }

        if (Number(producto.stock) <= 0) {
            inputCode.classList.add('input-error');
            setTimeout(() => inputCode.classList.remove('input-error'), 800);
            inputCode.value = '';
            return mostrarNotificacion(`No hay stock de ${producto.nombre}`, 'error');
        }

        const hoyISO = new Date().toISOString().slice(0, 10);
        const vencido = producto.fecha_vencimiento && producto.fecha_vencimiento < hoyISO;

        if (producto.a_retirar === true || vencido) {
            inputCode.classList.add('input-error');
            setTimeout(() => inputCode.classList.remove('input-error'), 800);
            inputCode.value = '';
            return mostrarNotificacion(`${producto.nombre} está marcado A RETIRAR`, 'error');
        }

        const promo = promoVigente(producto.id);
        const precioBase = Number(producto.precio);
        const esNxm = promo && promo.tipo === 'NXM' && Number(promo.lleva) >= 2 && Number(promo.paga) >= 1;
        const precio = (promo && !esNxm)
            ? Number((precioBase * (1 - Number(promo.descuento) / 100)).toFixed(2))
            : precioBase;

        const existe = carrito.find(item => item.id === producto.id);
        if (existe) existe.cantidad++;
        else carrito.push({
            id: producto.id,
            codigo: producto.codigo,
            nombre: producto.nombre,
            precio,
            precio_original: precioBase,
            descuento: promo ? Number(promo.descuento) : 0,
            promo: promo ? promo.nombre : null,
            promo_tipo: promo ? (esNxm ? 'NXM' : 'PORCENTAJE') : null,
            lleva: esNxm ? Number(promo.lleva) : null,
            paga: esNxm ? Number(promo.paga) : null,
            cantidad: 1,
            aplica_iva: producto.aplica_iva
        });
        
        inputCode.value = ''; renderCarrito();
    };

    function renderCarrito() {
        cartBody.innerHTML = '';

        const vacio = carrito.length === 0;
        const emptyEl = document.getElementById('cartEmpty');
        if (emptyEl) emptyEl.classList.toggle('hidden', !vacio);

        if (vacio) {
            actualizarTotales();
            return;
        }

        carrito.forEach((item, index) => {
            const linea = document.createElement('div');
            linea.className = 'cart-line';
            linea.innerHTML = `
                <div class="cart-line-info">
                    <span class="cart-line-name">${escaparTexto(item.nombre)}${etiquetaPromo(item)}</span>
                    <span class="cart-line-code">${escaparTexto(item.codigo || '')}</span>
                </div>
                <div class="cart-line-price">
                    $${item.precio.toFixed(2)}
                    ${item.promo_tipo === 'PORCENTAJE' && item.descuento ? `<s>$${item.precio_original.toFixed(2)}</s>` : ''}
                </div>
                <div class="qty-stepper">
                    <button type="button" onclick="cambiarCantidad(${index}, -1)" aria-label="Quitar una unidad">−</button>
                    <input type="number" class="input-cantidad" value="${item.cantidad}" min="1" onchange="actualizarCantidad(${index}, this.value)" aria-label="Cantidad">
                    <button type="button" onclick="cambiarCantidad(${index}, 1)" aria-label="Añadir una unidad">+</button>
                </div>
                <div class="cart-line-total">$${totalLinea(item).toFixed(2)}</div>
                <button type="button" class="cart-line-remove" onclick="eliminarItem(${index})" aria-label="Quitar producto">✕</button>
            `;
            cartBody.appendChild(linea);
        });

        actualizarTotales();
    }

    function actualizarTotales() {
        let sGrav = 0, sExento = 0;
        carrito.forEach(item => {
            const linea = totalLinea(item);
            if (item.aplica_iva) sGrav += linea; else sExento += linea;
        });
        const subtotal = sGrav + sExento, iva = sGrav * IVA_RATE, total = subtotal + iva;
        document.getElementById('tSub').textContent = '$' + subtotal.toFixed(2);
        document.getElementById('tIva').textContent = '$' + iva.toFixed(2);
        document.getElementById('tTot').textContent = '$' + total.toFixed(2);

        const unidades = carrito.reduce((suma, item) => suma + Number(item.cantidad || 0), 0);
        const contador = document.getElementById('cartCount');
        if (contador) contador.textContent = `${unidades} ${unidades === 1 ? 'artículo' : 'artículos'}`;

        const pista = document.getElementById('totalsHint');
        if (pista) pista.textContent = carrito.length === 0
            ? 'Sin productos'
            : `${carrito.length} ${carrito.length === 1 ? 'producto' : 'productos'}`;
    }

    window.cambiarCantidad = function (index, delta) {
        const item = carrito[index];
        if (!item) return;

        item.cantidad = Math.max(1, Number(item.cantidad || 1) + Number(delta));
        renderCarrito();
    };

    window.vaciarCarrito = async function () {
        if (carrito.length === 0) return;

        const confirmado = await abrirConfirmacion({
            titulo: 'Vaciar carrito',
            mensaje: 'Se quitarán todos los productos del carrito.',
            boton: 'Vaciar',
            peligro: true
        });

        if (!confirmado) return;

        carrito = [];
        renderCarrito();
    };

    window.actualizarCantidad = function(index, val) { let cant = parseInt(val) || 1; if (cant < 1) cant = 1; carrito[index].cantidad = cant; renderCarrito(); };
    window.eliminarItem = function(index) { carrito.splice(index, 1); renderCarrito(); };

    // ==================== COBRO: FORMA DE PAGO Y VUELTO ====================
    let cobroPendiente = null;
    let metodoPago = 'EFECTIVO';

    window.cobrar = function() {
        if (!turnoActual) return mostrarNotificacion('Debes abrir la caja primero', 'error');
        if (carrito.length === 0) return mostrarNotificacion('El carrito está vacío', 'error');

        const carritoCopia = carrito.map(item => ({ ...item, total: totalLinea(item) }));
        let sGrav = 0, sExento = 0;
        carritoCopia.forEach(item => { if (item.aplica_iva) sGrav += item.total; else sExento += item.total; });
        const subtotal = sGrav + sExento, iva = sGrav * IVA_RATE, total = subtotal + iva;

        cobroPendiente = { items: carritoCopia, subtotal, iva, total };

        document.getElementById('cobroTotal').textContent = '$' + total.toFixed(2);
        document.getElementById('cobroRecibido').value = '';
        document.getElementById('cobroDescuentoTipo').value = 'NINGUNO';
        document.getElementById('cobroDescuento').value = '';
        document.getElementById('cobroComprobante').value = 'TICKET';
        window.elegirMetodoPago('EFECTIVO');
        window.actualizarDescuento();
        cargarClientesVenta();
        document.getElementById('modalCobro').classList.remove('hidden');

        const campo = document.getElementById('cobroRecibido');
        if (campo.focus) campo.focus();
    };

    window.cerrarModalCobro = function () {
        document.getElementById('modalCobro').classList.add('hidden');
        cobroPendiente = null;
    };

    window.elegirMetodoPago = function (metodo) {
        metodoPago = metodo;

        document.getElementById('pagoEfectivo').classList.toggle('activo', metodo === 'EFECTIVO');
        document.getElementById('pagoTarjeta').classList.toggle('activo', metodo === 'TARJETA');
        document.getElementById('pagoTransferencia').classList.toggle('activo', metodo === 'TRANSFERENCIA');
        document.getElementById('cobroEfectivoCampos').classList.toggle('hidden', metodo !== 'EFECTIVO');

        window.actualizarVuelto();
    };

    function datosDescuento() {
        if (!cobroPendiente) return { monto: 0, totalFinal: 0 };

        const tipo = document.getElementById('cobroDescuentoTipo').value;
        const valor = numeroEscrito(document.getElementById('cobroDescuento').value);

        let monto = 0;
        if (tipo === 'PORCENTAJE') monto = cobroPendiente.total * (Math.min(Math.max(valor, 0), 100) / 100);
        else if (tipo === 'IMPORTE') monto = valor;

        monto = Math.min(Math.max(monto, 0), cobroPendiente.total);
        monto = Number(monto.toFixed(2));

        return { monto, totalFinal: Number((cobroPendiente.total - monto).toFixed(2)) };
    }

    // Acepta importes escritos con coma o con punto
    function numeroEscrito(valor) {
        const limpio = String(valor == null ? '' : valor)
            .replace(',', '.')
            .replace(/[^0-9.\-]/g, '');

        const numero = parseFloat(limpio);
        return isNaN(numero) ? 0 : numero;
    }

    window.actualizarDescuento = function () {
        if (!cobroPendiente) return;

        const tipo = document.getElementById('cobroDescuentoTipo').value;
        const campo = document.getElementById('cobroDescuento');
        campo.disabled = tipo === 'NINGUNO';
        if (tipo === 'NINGUNO') campo.value = '';

        const { totalFinal } = datosDescuento();
        document.getElementById('cobroTotal').textContent = '$' + totalFinal.toFixed(2);
        window.actualizarVuelto();
    };

    window.teclaCobro = function (valor) {
        const input = document.getElementById('cobroRecibido');
        if (!input) return;

        if (valor === 'borrar') {
            input.value = input.value.slice(0, -1);
        } else if (valor === 'limpiar') {
            input.value = '';
        } else {
            if (valor === '.' || valor === ',') {
                if (/[.,]/.test(input.value)) return;
                valor = ',';
            }

            if (input.value.length >= 12) return;
            input.value += valor;
        }

        window.actualizarVuelto();
    };

    window.ponerCobro = function (monto) {
        const input = document.getElementById('cobroRecibido');
        if (!input) return;

        input.value = String(monto);
        window.actualizarVuelto();
    };

    window.actualizarVuelto = function () {
        if (!cobroPendiente) return;

        const { totalFinal: total } = datosDescuento();
        const caja = document.getElementById('cobroVuelto');
        const boton = document.getElementById('btnConfirmarCobro');
        const recibido = numeroEscrito(document.getElementById('cobroRecibido').value);

        if (metodoPago !== 'EFECTIVO') {
            const nombre = metodoPago === 'TARJETA' ? 'tarjeta' : 'transferencia';
            caja.className = 'cobro-vuelto cobro-ok';
            caja.innerHTML = `Pago con ${nombre} por <b>$${total.toFixed(2)}</b>`;
            boton.disabled = false;
            return;
        }

        const vuelto = recibido - total;

        if (recibido <= 0) {
            caja.className = 'cobro-vuelto';
            caja.innerHTML = `Total a cobrar: <b>$${total.toFixed(2)}</b>`;
            boton.disabled = true;
        } else if (vuelto < 0) {
            caja.className = 'cobro-vuelto cobro-error';
            caja.innerHTML = `Faltan <b>$${Math.abs(vuelto).toFixed(2)}</b>`;
            boton.disabled = true;
        } else {
            caja.className = 'cobro-vuelto cobro-ok';
            caja.innerHTML = `Vuelto: <b>$${vuelto.toFixed(2)}</b>`;
            boton.disabled = false;
        }
    };

    // Venta sin conexión: se guarda en el navegador y se envía al volver internet
    async function cobrarSinConexion(datos) {
        const venta = {
            fecha: new Date().toISOString(),
            usuario: nombreUsuario(),
            items: datos.items.map(item => ({
                id: item.id,
                codigo: item.codigo,
                nombre: item.nombre,
                cantidad: item.cantidad,
                precio: item.precio,
                total: item.total,
                descuento: item.descuento,
                promo_tipo: item.promo_tipo,
                lleva: item.lleva,
                paga: item.paga
            })),
            subtotal: datos.subtotal,
            iva: datos.iva,
            total: datos.total,
            descuento: datos.descuento,
            metodo_pago: metodoPago,
            monto_recibido: datos.recibido,
            vuelto: datos.vuelto,
            cliente_id: datos.clienteId,
            cliente_nombre: datos.clienteNombre,
            tipo_comprobante: datos.tipoComprobante,
            precios: datos.items.map(item => ({
                id: item.id,
                precio: item.cantidad ? Number((item.total / item.cantidad).toFixed(4)) : item.precio
            }))
        };

        const localId = await Offline.encolarVenta(venta);

        if (localId == null) {
            return mostrarNotificacion('No se pudo guardar la venta sin conexión', 'error');
        }

        await Offline.descontarStock(datos.items);

        mostrarNotificacion(`Venta guardada sin conexión (#${localId}). Se enviará al volver internet.`, 'success');

        carrito = [];
        renderCarrito();
        window.cerrarModalCobro();
        Offline.actualizarBadge();

        if (typeof moduloTicket !== 'undefined') {
            try {
                moduloTicket.mostrar({
                    id: 'P' + localId,
                    usuario: nombreUsuario(),
                    items: datos.items.map(item => ({
                        ...item,
                        nombre: item.promo_tipo === 'NXM'
                            ? `${item.nombre} (${item.lleva}x${item.paga})`
                            : (item.descuento ? `${item.nombre} (-${item.descuento}%)` : item.nombre)
                    })),
                    subtotal: datos.subtotal,
                    iva: datos.iva,
                    total: datos.total,
                    descuento: datos.descuento,
                    metodo_pago: metodoPago,
                    monto_recibido: datos.recibido,
                    vuelto: datos.vuelto,
                    cliente: datos.clienteNombre,
                    tipo_comprobante: datos.tipoComprobante,
                    aviso: 'Venta guardada sin conexión. Pendiente de enviar.'
                });
            } catch (err) {
                console.warn('No se pudo mostrar el ticket provisional:', err);
            }
        }
    }

    window.confirmarCobro = async function () {
        if (!cobroPendiente) return;

        const { items, subtotal, iva } = cobroPendiente;
        const { monto: descuento, totalFinal: total } = datosDescuento();

        const selectCliente = document.getElementById('cobroCliente');
        const clienteId = selectCliente && selectCliente.value ? Number(selectCliente.value) : null;
        const clienteElegido = clienteId ? listaClientesVenta.find(c => Number(c.id) === clienteId) : null;
        const clienteNombre = clienteElegido ? clienteElegido.nombre : null;

        const tipoComprobante = document.getElementById('cobroComprobante').value || 'TICKET';

        // Comprobar stock antes de cobrar
        try {
            const { data: stockActual } = await supabaseClient
                .from('productos')
                .select('id, nombre, stock')
                .in('id', items.map(item => item.id));

            if (stockActual) {
                const sinStock = items.find(item => {
                    const producto = stockActual.find(p => String(p.id) === String(item.id));
                    return producto && Number(producto.stock) < Number(item.cantidad);
                });

                if (sinStock) {
                    const producto = stockActual.find(p => String(p.id) === String(sinStock.id));
                    return mostrarNotificacion(`No hay stock suficiente de ${producto.nombre}. Quedan ${producto.stock}.`, 'error');
                }
            }
        } catch (err) {
            /* si falla la comprobación, se intenta cobrar igual */
        }

        let recibido = total;
        let vuelto = 0;

        if (metodoPago === 'EFECTIVO') {
            recibido = numeroEscrito(document.getElementById('cobroRecibido').value);
            if (recibido < total) return mostrarNotificacion(`Faltan $${(total - recibido).toFixed(2)}`, 'error');
            vuelto = recibido - total;
        }

        const boton = document.getElementById('btnConfirmarCobro');

        if (typeof Offline !== 'undefined' && (typeof navigator !== 'undefined' && navigator.onLine === false)) {
            await cobrarSinConexion({ items, subtotal, iva, total, descuento, clienteId, clienteNombre, recibido, vuelto, tipoComprobante });
            return;
        }

        let ventaGuardada = false;

        try {
            if (boton) boton.disabled = true;
            mostrarNotificacion('Cobrando...', 'success');

            const { data, error } = await supabaseClient.rpc('realizar_venta', {
                p_usuario: nombreUsuario(),
                p_items: items.map(item => ({ id: item.id, cantidad: item.cantidad }))
            });
            if (error) throw error;
            ventaGuardada = true;

            // Guarda la forma de pago y el total real cobrado (con IVA).
            // Si la función nueva aún no está instalada, se usa la anterior.
            const cobro = await supabaseClient.rpc('registrar_cobro', {
                p_venta_id: data.venta_id,
                p_metodo: metodoPago,
                p_recibido: recibido,
                p_vuelto: vuelto,
                p_total: total
            });

            if (cobro.error) {
                const respaldo = await supabaseClient.rpc('registrar_pago', {
                    p_venta_id: data.venta_id,
                    p_metodo: metodoPago,
                    p_recibido: recibido,
                    p_vuelto: vuelto
                });

                if (respaldo.error) console.warn('No se pudo guardar la forma de pago:', respaldo.error.message);
                else console.warn('Falta ejecutar sql/008 para guardar el total con IVA.');
            }

            if (descuento > 0) {
                const guardadoDescuento = await supabaseClient.rpc('registrar_descuento', {
                    p_venta_id: data.venta_id,
                    p_descuento: descuento
                });
                if (guardadoDescuento.error) console.warn('No se pudo guardar el descuento:', guardadoDescuento.error.message);
            }

            const guardadoComprobante = await supabaseClient.rpc('registrar_comprobante', {
                p_venta_id: data.venta_id,
                p_tipo: tipoComprobante
            });
            if (guardadoComprobante.error) console.warn('No se pudo guardar el comprobante:', guardadoComprobante.error.message);

            if (clienteId) {
                const guardado = await supabaseClient.rpc('registrar_cliente', {
                    p_venta_id: data.venta_id,
                    p_cliente_id: clienteId,
                    p_nombre: clienteNombre
                });
                if (guardado.error) console.warn('No se pudo guardar el cliente:', guardado.error.message);
            }

            mostrarNotificacion(`¡Venta #${data.venta_id}!`, 'success');

            // El precio de cada línea debe ser el rebajado que se cobró
            const precios = await supabaseClient.rpc('actualizar_precios_venta', {
                p_venta_id: data.venta_id,
                p_items: items.map(item => ({
                    id: item.id,
                    precio: item.cantidad ? Number((item.total / item.cantidad).toFixed(4)) : item.precio
                }))
            });
            if (precios.error) console.warn('No se pudieron actualizar los precios de las líneas:', precios.error.message);

            cargarAvisoStock();

            carrito = [];
            renderCarrito();
            window.cerrarModalCobro();

            if (typeof moduloTicket !== 'undefined') {
                try {
                    moduloTicket.mostrar({
                        id: data.venta_id,
                        usuario: nombreUsuario(),
                        items: items.map(item => ({
                            ...item,
                            nombre: item.promo_tipo === 'NXM'
                                ? `${item.nombre} (${item.lleva}x${item.paga})`
                                : (item.descuento ? `${item.nombre} (-${item.descuento}%)` : item.nombre)
                        })),
                        subtotal,
                        iva,
                        total,
                        descuento,
                        metodo_pago: metodoPago,
                        monto_recibido: recibido,
                        vuelto,
                        cliente: clienteNombre,
                        tipo_comprobante: tipoComprobante
                    });
                } catch (errTicket) {
                    // La venta ya está guardada: un fallo del ticket no debe parecer un cobro fallido
                    console.warn('La venta se guardó, pero no se pudo mostrar el ticket:', errTicket);
                }
            }
            if (!document.getElementById('admin-view').classList.contains('hidden')) cargarProductosAdmin();
        } catch (err) {
            const texto = String((err && err.message) || '');
            const esRed = /failed to fetch|network|load failed|timeout|tardó|fetch/i.test(texto);

            if (esRed && !ventaGuardada && typeof Offline !== 'undefined') {
                // El servidor no respondió: se guarda la venta para enviarla luego
                await cobrarSinConexion({ items, subtotal, iva, total, descuento, clienteId, clienteNombre, recibido, vuelto, tipoComprobante });
                return;
            }

            mostrarNotificacion('No se pudo cobrar. ' + mensajeError(err), 'error');
        } finally {
            if (boton) boton.disabled = false;
        }
    };

    // Convierte los errores técnicos en mensajes sencillos para el usuario
    function conTiempoLimite(promesa, ms = 15000) {
        return Promise.race([
            promesa,
            new Promise((_, rechazar) => setTimeout(
                () => rechazar(new Error('La operación tardó demasiado. Revisa la conexión.')),
                ms
            ))
        ]);
    }

    // Errores específicos al guardar productos
    function mensajeErrorProducto(err) {
        const texto = String((err && err.message) || '');

        if (/duplicate key/i.test(texto)) return 'Ya existe un producto con ese código.';
        if (/row-level security|permission denied|insufficient privilege/i.test(texto)) {
            return 'No tienes permiso para guardar productos. [' + texto + ']';
        }
        if (/column .* does not exist/i.test(texto)) {
            const campo = texto.match(/column\s+"?([^\s"]+)"?\s+does not exist/i);
            return 'Falta el campo "' + (campo ? campo[1] : 'desconocido') + '" en la base de datos. Ejecuta los SQL pendientes.';
        }

        return texto || 'Algo salió mal.';
    }

    function mensajeError(err) {
        const texto = String((err && err.message) || err || '');
        console.error('Detalle técnico:', texto);

        if (!texto) return 'Algo salió mal. Inténtalo otra vez.';
        if (/failed to fetch|networkerror|load failed|network request failed/i.test(texto)) {
            return 'Sin conexión con el servidor. Se usará el modo local.';
        }
        if (/jwt|token|not authenticated|invalid claim|401|pgrst301/i.test(texto)) {
            return 'Tu sesión caducó. Cierra sesión y vuelve a entrar.';
        }
        if (/row-level security|permission denied|insufficient privilege/i.test(texto)) {
            return 'No tienes permiso para esta acción.';
        }
        if (/could not find the table|pgrst205|could not find the function|pgrst202/i.test(texto)) {
            return 'falta configurar la base de datos (tabla o función no encontrada). Ejecuta los scripts SQL pendientes.';
        }
        if (/stock|existencia|inventario/i.test(texto)) return 'No hay stock suficiente para esa venta.';
        if (/violates foreign key constraint/i.test(texto)) return 'No se puede eliminar porque está en uso.';
        if (/row-level security|permission denied/i.test(texto)) return 'No hay permiso para esta acción.';
        if (/duplicate key/i.test(texto)) return 'Ese dato ya existe.';
        if (/does not exist/i.test(texto)) return 'Falta configurar la base de datos. Avisa al administrador.';
        return 'Algo salió mal. Inténtalo otra vez.';
    }
        // ==================== GESTIÓN DE PRODUCTOS ====================
    window.cargarProductosAdmin = async function() {
        const tbody = document.getElementById('productTableBody'); if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="14" class="empty">Cargando...</td></tr>';

        const sinRed = (typeof navigator !== 'undefined' && navigator.onLine === false);

        if (!sinRed) {
            try {
                const { data, error } = await conTiempoLimite(
                    supabaseClient
                        .from('productos')
                        .select(`*, categorias (nombre), proveedores (nombre), unidades_medida (abreviatura)`)
                        .order('nombre'),
                    8000
                );

                if (error) throw error;

                todosLosProductos = data || [];

                if (typeof Offline !== 'undefined') {
                    Offline.guardarProductos(todosLosProductos);
                }

                filtrarProductos();
                return;
            } catch (err) {
                /* sin respuesta: se usa la copia local */
            }
        }

        if (typeof Offline !== 'undefined') {
            todosLosProductos = await Offline.productosCache();

            if (todosLosProductos && todosLosProductos.length) {
                filtrarProductos();
                return;
            }
        }

        tbody.innerHTML = '<tr><td colspan="14" class="empty" style="color:#b91c1c;">Sin conexión y sin copia local de productos</td></tr>';
    };

    window.filtrarProductos = function() {
        const query = document.getElementById('searchProduct').value.toLowerCase().trim();
        productosFiltrados = todosLosProductos.filter(p => {
            if (!mostrarOcultos && p.activo === false) return false;
            if (!query) return true;
            return (p.codigo.toLowerCase().includes(query) || p.nombre.toLowerCase().includes(query) || (p.categorias && p.categorias.nombre.toLowerCase().includes(query)) || (p.proveedores && p.proveedores.nombre.toLowerCase().includes(query)));
        });
        paginaActual = 1; renderProductosPaginados();
    };

    window.cambiarItemsPorPagina = function(val) { itemsPorPagina = parseInt(val); paginaActual = 1; renderProductosPaginados(); };
    window.cambiarPagina = function(delta) { const totalPaginas = Math.ceil(productosFiltrados.length / itemsPorPagina); const nueva = paginaActual + delta; if (nueva >= 1 && nueva <= totalPaginas) { paginaActual = nueva; renderProductosPaginados(); } };

    function renderProductosPaginados() {
        const tbody = document.getElementById('productTableBody'); tbody.innerHTML = '';
        const total = productosFiltrados.length, totalPaginas = Math.ceil(total / itemsPorPagina) || 1;
        const inicio = (paginaActual - 1) * itemsPorPagina, fin = inicio + itemsPorPagina;
        const pagina = productosFiltrados.slice(inicio, fin);

        if (pagina.length === 0) { tbody.innerHTML = '<tr><td colspan="14" class="empty">No hay productos que coincidan</td></tr>'; }
        else {
            pagina.forEach(prod => {
                const pC = Number(prod.precio_compra) || 0, pV = Number(prod.precio) || 0;
                const margen = pV - pC, pct = pC > 0 ? ((margen / pC) * 100).toFixed(1) : '0.0';
                const oculto = prod.activo === false;
                const hoyISO = new Date().toISOString().slice(0, 10);
                const marcadoRetirar = prod.a_retirar === true || (prod.fecha_vencimiento && prod.fecha_vencimiento < hoyISO);
                const etiquetaRetirar = marcadoRetirar ? ' <span class="badge-retirar">A RETIRAR</span>' : '';
                const etiquetaPendiente = prod.pendiente_sync
                    ? ' <span class="badge-retirar" style="background:#fef3c7;color:#92400e;">Pendiente</span>'
                    : '';
                const tr = document.createElement('tr');
                if (oculto) tr.className = 'fila-oculta';
                const tdImg = document.createElement('td');
                tdImg.style.cursor = 'pointer';
                tdImg.title = 'Ver imagen y editar';
                tdImg.innerHTML = prod.imagen_url
                    ? `<img src="${prod.imagen_url}" class="img-thumbnail" alt="Producto">`
                    : `<div class="img-thumbnail" style="background:#e2e8f0;"></div>`;
                tdImg.onclick = () => verProducto(prod.id);

                const botonFinal = oculto
                    ? `<button class="btn-icon btn-ver" title="Volver a mostrar" onclick="restaurarProducto(${prod.id})">♻️</button>`
                    : `<button class="btn-icon btn-danger" title="Quitar del listado" onclick="eliminarProducto(${prod.id})">🗑️</button>`;

                tr.innerHTML = `
                    <td>${prod.codigo}</td><td>${escaparTexto(prod.nombre)}${etiquetaRetirar}${etiquetaPendiente}</td><td>${prod.categorias ? prod.categorias.nombre : '-'}</td><td>${prod.unidades_medida ? prod.unidades_medida.abreviatura : '-'}</td><td>${prod.stock_minimo || 0}</td><td style="font-weight:bold; color:${prod.stock <= prod.stock_minimo ? 'red' : 'green'}">${prod.stock}</td><td>$${pC.toFixed(2)}</td><td>$${pV.toFixed(2)}</td><td style="color: ${prod.aplica_iva ? '#16a34a' : '#dc2626'}; font-weight:bold;">${prod.aplica_iva ? Number((IVA_RATE * 100).toFixed(2)) + '%' : 'No'}</td><td>$${margen.toFixed(2)}</td><td>${pct}%</td><td>${prod.proveedores ? prod.proveedores.nombre : '-'}</td><td class="td-acciones"><button class="btn-icon btn-stock" title="Entrada / salida de stock" onclick="abrirModalStock(${prod.id})">📦</button><button class="btn-icon btn-ver" title="Ver y editar" onclick="verProducto(${prod.id})">✏️</button>${botonFinal}</td>`;
                tr.insertBefore(tdImg, tr.firstChild); tbody.appendChild(tr);
            });
        }
        document.getElementById('paginationInfo').textContent = `Mostrando ${pagina.length} de ${total} productos`;
        document.getElementById('pageInfo').textContent = `Página ${paginaActual} de ${totalPaginas}`;
        document.getElementById('prevPageBtn').disabled = (paginaActual === 1);
        document.getElementById('nextPageBtn').disabled = (paginaActual === totalPaginas);
    }

    window.guardarProducto = async function() {
        const codigo = document.getElementById('newCodigo').value.trim(), nombre = document.getElementById('newNombre').value.trim();
        const pVenta = parseFloat(document.getElementById('newPrecio').value), pCompra = parseFloat(document.getElementById('newPrecioCompra').value) || 0;
        const stock = parseInt(document.getElementById('newStock').value), stockMin = parseInt(document.getElementById('newStockMin').value) || 0;
        
        const proveedor_id = document.getElementById('newProveedor').value || null;
        const categoria_id = document.getElementById('newCategoria').value || null;
        const subcategoria_id = document.getElementById('newSubcategoria').value || null;
        const unidad_medida_id = document.getElementById('newMedidaSelect').value || null;
        const ubicacion_id = document.getElementById('newUbicacion').value || null;
        const aplica_iva = document.getElementById('newAplicaIva').checked;
        const permite_devolucion = document.getElementById('newPermiteDevolucion').checked;
        const fecha_vencimiento = document.getElementById('newVencimiento').value || null;
        
        if (!codigo || !nombre || isNaN(pVenta) || isNaN(stock)) return mostrarNotificacion('Completa los campos obligatorios', 'error');

        // Sin conexión: se crea en local y se sincroniza al volver internet
        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && typeof Offline !== 'undefined') {
            if (todosLosProductos.some(p => String(p.codigo) === codigo)) {
                return mostrarNotificacion('Ya existe un producto con ese código', 'error');
            }

            const tempId = -Date.now();
            const datos = {
                codigo, nombre, precio: pVenta, precio_compra: pCompra,
                stock, stock_minimo: stockMin, proveedor_id, categoria_id,
                subcategoria_id, unidad_medida_id, ubicacion_id,
                aplica_iva, permite_devolucion, fecha_vencimiento, imagen_url: null
            };

            const categoria = listaCategorias.find(c => String(c.id) === String(categoria_id));
            const proveedor = listaProveedores.find(p => String(p.id) === String(proveedor_id));
            const unidad = listaUMedidas.find(u => String(u.id) === String(unidad_medida_id));

            const producto = {
                ...datos,
                id: tempId,
                activo: true,
                pendiente_sync: true,
                categorias: categoria ? { nombre: categoria.nombre } : null,
                proveedores: proveedor ? { nombre: proveedor.nombre } : null,
                unidades_medida: unidad ? { abreviatura: unidad.abreviatura } : null
            };

            todosLosProductos.push(producto);
            await Offline.guardarProductos([producto]);
            await Offline.encolarOperacion({ tipo: 'PRODUCTO_CREAR', tempId, datos });

            limpiarFormularios();
            cargarProductosAdmin();
            mostrarNotificacion('Producto guardado sin conexión. Se sincronizará.', 'success');
            return;
        }
        
        try {
            mostrarNotificacion('Guardando...', 'success');
            let imagen_url = null;
            const fileInput = document.getElementById('newImagen');
            
            if (fileInput.files.length > 0) {
                const file = fileInput.files[0], fileExt = file.name.split('.').pop(), fileName = `${Date.now()}.${fileExt}`;
                const { error: uploadError } = await supabaseClient.storage.from('productos-imagenes').upload(fileName, file);
                if (uploadError) throw uploadError;
                const { data: urlData } = supabaseClient.storage.from('productos-imagenes').getPublicUrl(fileName);
                imagen_url = urlData.publicUrl;
            }
            
            const datosProducto = {
                codigo, nombre, precio: pVenta, precio_compra: pCompra,
                stock, stock_minimo: stockMin, proveedor_id, categoria_id,
                subcategoria_id, unidad_medida_id, ubicacion_id, imagen_url,
                aplica_iva, fecha_vencimiento
            };

            let { error } = await supabaseClient.from('productos').insert([{ ...datosProducto, permite_devolucion }]);

            // Compatibilidad si aún no se ejecutó el SQL de la columna permite_devolucion
            if (error && /permite_devolucion/i.test(String(error.message || ''))) {
                const reintento = await supabaseClient.from('productos').insert([datosProducto]);
                error = reintento.error;
            }

            if (error) throw error;
            mostrarNotificacion('Producto añadido', 'success'); 
            limpiarFormularios(); 
            cargarProductosAdmin();
            
        } catch (err) { 
            mostrarNotificacion('No se pudo guardar. ' + mensajeErrorProducto(err), 'error'); 
        }
    };

    window.eliminarProducto = async function (id) {
        const prod = todosLosProductos.find(p => p.id === id);
        const nombre = prod ? prod.nombre : 'este producto';

        const confirmado = await abrirConfirmacion({
            titulo: 'Quitar producto',
            mensaje: `"${nombre}" dejará de aparecer en el listado y en el POS. Sus ventas anteriores se conservan.`,
            boton: 'Quitar',
            peligro: true
        });
        if (!confirmado) return;

        const { error } = await supabaseClient.from('productos').update({ activo: false }).eq('id', id);
        if (error) return mostrarNotificacion('No se pudo quitar. ' + mensajeError(error), 'error');

        // Comprobamos que el cambio se guardó de verdad (RLS puede descartarlo sin error)
        const { data: comprobado } = await supabaseClient.from('productos').select('activo').eq('id', id).single();
        if (!comprobado || comprobado.activo !== false) {
            return mostrarNotificacion('La base de datos no permitió quitar el producto.', 'error');
        }

        mostrarNotificacion('Producto quitado del listado', 'success');
        cargarProductosAdmin();
    };

    window.restaurarProducto = async function (id) {
        const { error } = await supabaseClient.from('productos').update({ activo: true }).eq('id', id);
        if (error) return mostrarNotificacion('No se pudo restaurar. ' + mensajeError(error), 'error');

        const { data: comprobado } = await supabaseClient.from('productos').select('activo').eq('id', id).single();
        if (!comprobado || comprobado.activo !== true) {
            return mostrarNotificacion('La base de datos no permitió restaurar el producto.', 'error');
        }

        mostrarNotificacion('Producto restaurado', 'success');
        cargarProductosAdmin();
    };

    window.cambiarVerOcultos = function (valor) {
        mostrarOcultos = !!valor;
        filtrarProductos();
    };

    // ==================== VER / EDITAR PRODUCTO ====================
    let productoEditando = null;
    let imagenQuitada = false;
    let modoDuplicar = false;

    function escaparTexto(texto) {
        return String(texto == null ? '' : texto)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function llenarSelect(id, items, valor, texto) {
        const sel = document.getElementById(id);
        if (!sel) return;
        sel.innerHTML = '<option value="">—</option>';
        (items || []).forEach(item => {
            const opt = document.createElement('option');
            opt.value = item.id;
            opt.textContent = texto(item);
            sel.appendChild(opt);
        });
        sel.value = valor != null ? String(valor) : '';
    }

    async function cargarSubcategoriasEdicion(categoriaId, seleccionada) {
        const sel = document.getElementById('prodSubcategoria');
        if (!sel) return;
        sel.innerHTML = '<option value="">—</option>';
        if (!categoriaId) return;

        const subs = await subcategoriasDe(categoriaId);

        subs.forEach(sub => {
            const opt = document.createElement('option');
            opt.value = sub.id;
            opt.textContent = sub.nombre;
            sel.appendChild(opt);
        });
        sel.value = seleccionada != null ? String(seleccionada) : '';
    }

    window.cambiarCategoriaEdicion = function (categoriaId) {
        cargarSubcategoriasEdicion(categoriaId, null);
    };

    function mostrarImagenProducto(url) {
        const img = document.getElementById('prodImagen');
        const sin = document.getElementById('prodSinImagen');
        if (url) {
            img.src = url;
            img.classList.remove('hidden');
            sin.classList.add('hidden');
        } else {
            img.removeAttribute('src');
            img.classList.add('hidden');
            sin.classList.remove('hidden');
        }
    }

    window.verProducto = async function (id) {
        const prod = todosLosProductos.find(p => p.id === id);
        if (!prod) return mostrarNotificacion('No se encontró el producto', 'error');

        if (prod.pendiente_sync || Number(prod.id) < 0) {
            return mostrarNotificacion('Espera a que se sincronice para editar este producto', 'error');
        }

        // Si aún no se cargaron los catálogos, se recargan antes de abrir
        if (!listaCategorias.length || !listaUMedidas.length) {
            await cargarDatosIniciales();
        }

        productoEditando = prod;
        imagenQuitada = false;
        modoDuplicar = false;

        document.getElementById('prodModalTitulo').textContent = 'Ver y editar producto';
        const btnDuplicar = document.getElementById('btnDuplicarProducto');
        if (btnDuplicar) btnDuplicar.style.display = 'inline-flex';
        document.getElementById('prodNombre').value = prod.nombre || '';
        document.getElementById('prodCodigo').value = prod.codigo || '';
        document.getElementById('prodPrecioCompra').value = prod.precio_compra != null ? prod.precio_compra : 0;
        document.getElementById('prodPrecio').value = prod.precio != null ? prod.precio : 0;
        document.getElementById('prodStock').value = prod.stock != null ? prod.stock : 0;
        document.getElementById('prodStockMin').value = prod.stock_minimo != null ? prod.stock_minimo : 0;
        document.getElementById('prodAplicaIva').checked = !!prod.aplica_iva;
        document.getElementById('prodPermiteDevolucion').checked = prod.permite_devolucion !== false;
        document.getElementById('prodVencimiento').value = prod.fecha_vencimiento || '';

        llenarSelect('prodCategoria', listaCategorias, prod.categoria_id, c => c.nombre);
        llenarSelect('prodProveedor', listaProveedores, prod.proveedor_id, p => p.nombre);
        llenarSelect('prodUbicacion', listaUbicaciones, prod.ubicacion_id, u => u.nombre);
        llenarSelect('prodMedida', listaUMedidas, prod.unidad_medida_id, u => `${u.abreviatura} - ${u.nombre}`);

        await cargarSubcategoriasEdicion(prod.categoria_id, prod.subcategoria_id);

        mostrarImagenProducto(prod.imagen_url);
        document.getElementById('prodNuevaImagen').value = '';
        document.getElementById('modalProducto').classList.remove('hidden');
    };

    window.duplicarProducto = function () {
        if (!productoEditando) return;

        modoDuplicar = true;
        document.getElementById('prodModalTitulo').textContent = 'Duplicar producto';
        document.getElementById('prodNombre').value = (productoEditando.nombre || '') + ' (copia)';
        document.getElementById('prodCodigo').value = '';
        document.getElementById('prodStock').value = 0;

        const btnDuplicar = document.getElementById('btnDuplicarProducto');
        if (btnDuplicar) btnDuplicar.style.display = 'none';

        const campoCodigo = document.getElementById('prodCodigo');
        if (campoCodigo.focus) campoCodigo.focus();

        mostrarNotificacion('Ponle un código nuevo y pulsa Guardar', 'success');
    };

    window.quitarImagenProducto = function () {
        imagenQuitada = true;
        document.getElementById('prodNuevaImagen').value = '';
        mostrarImagenProducto(null);
    };

    window.cerrarModalProducto = function () {
        document.getElementById('modalProducto').classList.add('hidden');
        productoEditando = null;
        modoDuplicar = false;
    };

    window.guardarEdicionProducto = async function () {
        if (!productoEditando) return;

        if ((typeof navigator !== 'undefined' && navigator.onLine === false)) {
            return mostrarNotificacion('Sin conexión: no se puede guardar el producto', 'error');
        }

        try {
            const { data: sesion } = await supabaseClient.auth.getSession();
            if (!sesion || !sesion.session) {
                return mostrarNotificacion('Tu sesión caducó. Cierra sesión y vuelve a entrar.', 'error');
            }
        } catch (err) {
            /* si falla la comprobación, se intenta guardar igual */
        }

        const botonGuardar = document.getElementById('btnGuardarEdicion');
        if (botonGuardar) {
            botonGuardar.disabled = true;
            botonGuardar.textContent = 'Guardando...';
        }

        const nombre = document.getElementById('prodNombre').value.trim();
        const codigo = document.getElementById('prodCodigo').value.trim();
        const precio = parseFloat(document.getElementById('prodPrecio').value);
        const precioCompra = parseFloat(document.getElementById('prodPrecioCompra').value) || 0;
        const stock = parseInt(document.getElementById('prodStock').value);
        const stockMin = parseInt(document.getElementById('prodStockMin').value) || 0;

        if (!nombre || !codigo || isNaN(precio) || isNaN(stock)) {
            return mostrarNotificacion('Completa nombre, código, precio y stock', 'error');
        }

        // Sin conexión: se guarda en local y se sincroniza después
        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && typeof Offline !== 'undefined') {
            const datos = {
                nombre,
                codigo,
                precio,
                precio_compra: precioCompra,
                stock,
                stock_minimo: stockMin,
                categoria_id: document.getElementById('prodCategoria').value || null,
                subcategoria_id: document.getElementById('prodSubcategoria').value || null,
                proveedor_id: document.getElementById('prodProveedor').value || null,
                unidad_medida_id: document.getElementById('prodMedida').value || null,
                ubicacion_id: document.getElementById('prodUbicacion').value || null,
                aplica_iva: document.getElementById('prodAplicaIva').checked,
                permite_devolucion: document.getElementById('prodPermiteDevolucion').checked,
                fecha_vencimiento: document.getElementById('prodVencimiento').value || null,
                imagen_url: imagenQuitada ? null : (productoEditando.imagen_url || null)
            };

            if (modoDuplicar) {
                if (todosLosProductos.some(p => String(p.codigo) === codigo)) {
                    return mostrarNotificacion('Ya existe un producto con ese código', 'error');
                }

                const tempId = -Date.now();
                const producto = { ...datos, id: tempId, activo: true, pendiente_sync: true };

                todosLosProductos.push(producto);
                await Offline.guardarProductos([producto]);
                await Offline.encolarOperacion({ tipo: 'PRODUCTO_CREAR', tempId, datos });
            } else {
                const producto = { ...productoEditando, ...datos, pendiente_sync: true };
                const indice = todosLosProductos.findIndex(p => p.id === productoEditando.id);

                if (indice >= 0) todosLosProductos[indice] = producto;

                await Offline.guardarProductos([producto]);
                await Offline.encolarOperacion({ tipo: 'PRODUCTO_EDITAR', producto_id: productoEditando.id, datos });
            }

            cerrarModalProducto();
            cargarProductosAdmin();
            mostrarNotificacion(modoDuplicar
                ? 'Producto duplicado sin conexión. Se sincronizará.'
                : 'Cambios guardados sin conexión. Se sincronizarán.', 'success');
            return;
        }

        try {
            mostrarNotificacion('Guardando...', 'success');

            let imagenUrl = imagenQuitada ? null : (productoEditando.imagen_url || null);
            const archivo = document.getElementById('prodNuevaImagen').files[0];

            if (archivo) {
                const extension = archivo.name.split('.').pop();
                const nombreArchivo = `${Date.now()}.${extension}`;
                const { error: errorSubida } = await supabaseClient.storage
                    .from('productos-imagenes')
                    .upload(nombreArchivo, archivo);
                if (errorSubida) throw errorSubida;

                const { data: urlData } = supabaseClient.storage
                    .from('productos-imagenes')
                    .getPublicUrl(nombreArchivo);
                imagenUrl = urlData.publicUrl;
            }

            const datos = {
                nombre,
                codigo,
                precio,
                precio_compra: precioCompra,
                stock,
                stock_minimo: stockMin,
                categoria_id: document.getElementById('prodCategoria').value || null,
                subcategoria_id: document.getElementById('prodSubcategoria').value || null,
                proveedor_id: document.getElementById('prodProveedor').value || null,
                unidad_medida_id: document.getElementById('prodMedida').value || null,
                ubicacion_id: document.getElementById('prodUbicacion').value || null,
                aplica_iva: document.getElementById('prodAplicaIva').checked,
                permite_devolucion: document.getElementById('prodPermiteDevolucion').checked,
                fecha_vencimiento: document.getElementById('prodVencimiento').value || null,
                imagen_url: imagenUrl
            };

            let error;

            if (modoDuplicar) {
                const resultado = await conTiempoLimite(supabaseClient.from('productos').insert([datos]));
                error = resultado.error;
            } else {
                const resultado = await conTiempoLimite(
                    supabaseClient.from('productos').update(datos).eq('id', productoEditando.id)
                );
                error = resultado.error;
            }

            // Compatibilidad si aún no existe la columna permite_devolucion
            if (error && /permite_devolucion/i.test(String(error.message || ''))) {
                const { permite_devolucion, ...sinCampo } = datos;
                const reintento = await conTiempoLimite(
                    modoDuplicar
                        ? supabaseClient.from('productos').insert([sinCampo])
                        : supabaseClient.from('productos').update(sinCampo).eq('id', productoEditando.id)
                );
                error = reintento.error;
            }

            if (error) throw error;

            // Comprobar que el cambio quedó realmente guardado
            if (!modoDuplicar) {
                const { data: verificado } = await supabaseClient
                    .from('productos')
                    .select('id,nombre,precio,stock')
                    .eq('id', productoEditando.id)
                    .single();

                if (!verificado || verificado.nombre !== nombre) {
                    throw new Error('La base de datos no confirmó el cambio. Inténtalo otra vez.');
                }
            }

            mostrarNotificacion(modoDuplicar ? 'Producto duplicado' : 'Producto guardado', 'success');
            cerrarModalProducto();
            cargarProductosAdmin();
        } catch (err) {
            mostrarNotificacion('No se pudo guardar. ' + mensajeErrorProducto(err), 'error');
        } finally {
            const botonGuardar = document.getElementById('btnGuardarEdicion');
            if (botonGuardar) {
                botonGuardar.disabled = false;
                botonGuardar.textContent = 'Guardar cambios';
            }
        }
    };

    // Vista previa al elegir una imagen nueva
    const inputImagenProducto = document.getElementById('prodNuevaImagen');
    if (inputImagenProducto) {
        inputImagenProducto.addEventListener('change', (e) => {
            const archivo = e.target.files[0];
            if (archivo) {
                imagenQuitada = false;
                mostrarImagenProducto(URL.createObjectURL(archivo));
            }
        });
    }

    // ==================== ENTRADA / SALIDA DE STOCK ====================
    let stockProducto = null;
    let tipoStock = 'ENTRADA';

    function actualizarResumenStock() {
        const resumen = document.getElementById('stockResumen');
        if (!resumen || !stockProducto) return;

        const cantidad = parseInt(document.getElementById('stockCantidad').value) || 0;
        const base = Number(stockProducto.stock) || 0;
        const despues = tipoStock === 'ENTRADA' ? base + cantidad : base - cantidad;

        resumen.className = 'stock-resumen' + (despues < 0 ? ' stock-error' : '');
        resumen.innerHTML = `Ahora hay <b>${base}</b> · quedarán <b>${despues}</b>`;
    }

    window.elegirTipoStock = function (tipo) {
        tipoStock = tipo;

        document.getElementById('stockTipoEntrada').classList.toggle('activo', tipo === 'ENTRADA');
        document.getElementById('stockTipoSalida').classList.toggle('activo', tipo === 'SALIDA');
        document.getElementById('stockCantidadLabel').textContent = tipo === 'ENTRADA'
            ? '¿Cuántas unidades entran?'
            : '¿Cuántas unidades salen?';

        actualizarResumenStock();
    };

    window.abrirModalStock = function (id) {
        const prod = todosLosProductos.find(p => p.id === id);
        if (!prod) return mostrarNotificacion('No se encontró el producto', 'error');

        stockProducto = prod;
        document.getElementById('stockProducto').textContent = prod.nombre;
        document.getElementById('stockCantidad').value = '';
        document.getElementById('stockMotivo').value = '';
        document.getElementById('stockHistorial').innerHTML = '';
        window.elegirTipoStock('ENTRADA');
        actualizarResumenStock();
        document.getElementById('modalStock').classList.remove('hidden');
        cargarHistorialStock(prod.id);
    };

    window.cerrarModalStock = function () {
        document.getElementById('modalStock').classList.add('hidden');
        stockProducto = null;
    };

    async function cargarHistorialStock(productoId) {
        const cont = document.getElementById('stockHistorial');
        if (!cont) return;
        cont.innerHTML = '<p class="stock-vacio">Cargando historial...</p>';

        const { data, error } = await supabaseClient
            .from('movimientos_stock')
            .select('tipo, cantidad, motivo, created_at')
            .eq('producto_id', productoId)
            .order('created_at', { ascending: false })
            .limit(5);

        if (error) {
            cont.innerHTML = '<p class="stock-vacio">Historial no disponible todavía</p>';
            return;
        }
        if (!data || data.length === 0) {
            cont.innerHTML = '<p class="stock-vacio">Sin movimientos todavía</p>';
            return;
        }

        cont.innerHTML = '<h4>Últimos movimientos</h4>' + data.map(mov => `
            <div class="movimiento">
                <span class="${mov.tipo === 'ENTRADA' ? 'mov-entrada' : 'mov-salida'}">${mov.tipo === 'ENTRADA' ? '+' : '−'}${mov.cantidad}</span>
                <span class="mov-motivo">${mov.motivo ? escaparTexto(mov.motivo) : 'Sin motivo'}</span>
                <span class="mov-fecha">${new Date(mov.created_at).toLocaleString()}</span>
            </div>`).join('');
    }

    window.guardarMovimientoStock = async function () {
        if (!stockProducto) return;

        const cantidad = parseInt(document.getElementById('stockCantidad').value) || 0;
        if (cantidad < 1) return mostrarNotificacion('Escribe cuántas unidades', 'error');

        const motivo = document.getElementById('stockMotivo').value.trim();
        const id = stockProducto.id;

        const guardarOffline = async () => {
            await Offline.encolarOperacion({
                tipo: 'MOVIMIENTO_STOCK',
                movimiento: tipoStock,
                producto_id: id,
                cantidad,
                motivo: motivo || null,
                usuario: nombreUsuario()
            });

            await Offline.ajustarStock(id, tipoStock === 'ENTRADA' ? cantidad : -cantidad);

            mostrarNotificacion('Movimiento guardado sin conexión. Se sincronizará.', 'success');
            cerrarModalStock();
            cargarProductosAdmin();
        };

        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && typeof Offline !== 'undefined') {
            return guardarOffline();
        }

        try {
            mostrarNotificacion('Guardando...', 'success');

            const { data: actual, error: errorLectura } = await conTiempoLimite(
                supabaseClient.from('productos').select('stock').eq('id', id).single(),
                6000
            );
            if (errorLectura) throw errorLectura;

            const fila = Array.isArray(actual) ? actual[0] : actual;
            const stockAnterior = Number(fila && fila.stock != null ? fila.stock : stockProducto.stock) || 0;
            const stockNuevo = tipoStock === 'ENTRADA' ? stockAnterior + cantidad : stockAnterior - cantidad;

            if (stockNuevo < 0) {
                return mostrarNotificacion(`Solo hay ${stockAnterior} unidades`, 'error');
            }

            const { error: errorStock } = await conTiempoLimite(
                supabaseClient.from('productos').update({ stock: stockNuevo }).eq('id', id),
                6000
            );
            if (errorStock) throw errorStock;

            const { error: errorMovimiento } = await conTiempoLimite(
                supabaseClient.from('movimientos_stock').insert([{
                    producto_id: id,
                    tipo: tipoStock,
                    cantidad,
                    stock_anterior: stockAnterior,
                    stock_nuevo: stockNuevo,
                    motivo: motivo || null,
                    usuario: nombreUsuario()
                }]),
                6000
            );

            if (errorMovimiento) {
                console.warn('No se pudo guardar el movimiento:', errorMovimiento.message);
            }

            mostrarNotificacion(`Stock: ${stockAnterior} → ${stockNuevo}`, 'success');
            cerrarModalStock();
            cargarProductosAdmin();
        } catch (err) {
            const texto = String((err && err.message) || '');
            if (typeof Offline !== 'undefined' && /failed to fetch|network|load failed|tardó|timeout|fetch/i.test(texto)) {
                return guardarOffline();
            }

            mostrarNotificacion('No se pudo guardar. ' + mensajeError(err), 'error');
        }
    };

    const inputStockCantidad = document.getElementById('stockCantidad');
    if (inputStockCantidad) inputStockCantidad.addEventListener('input', actualizarResumenStock);

    // Borra un registro y comprueba que realmente se borró
    // (RLS puede bloquear el DELETE sin devolver error).
    async function borrarRegistro(tabla, id) {
        const { error } = await supabaseClient.from(tabla).delete().eq('id', id);
        if (error) return { ok: false, mensaje: mensajeError(error) };

        const { data } = await supabaseClient.from(tabla).select('id').eq('id', id).limit(1);
        if (data && data.length > 0) return { ok: false, mensaje: 'la base de datos no permitió el borrado.' };

        return { ok: true };
    }
    // ==================== COMPRAS (ENTRADA DE MERCANCÍA) ====================
    let lineasCompra = [];

    async function cargarCompras() {
        const selProducto = document.getElementById('compraProducto');
        if (selProducto) {
            const elegido = selProducto.value;
            selProducto.innerHTML = '<option value="">Seleccione...</option>' +
                todosLosProductos.map(p => `<option value="${p.id}">${escaparTexto(p.nombre)}</option>`).join('');
            selProducto.value = elegido;
        }

        const selProveedor = document.getElementById('compraProveedor');
        if (selProveedor) {
            const elegido = selProveedor.value;
            selProveedor.innerHTML = '<option value="">Sin proveedor</option>' +
                listaProveedores.map(p => `<option value="${p.id}">${escaparTexto(p.nombre)}</option>`).join('');
            selProveedor.value = elegido;
        }

        const tbody = document.getElementById('comprasTableBody');
        if (!tbody) return;

        tbody.innerHTML = '<tr><td colspan="5" class="empty">Cargando...</td></tr>';

        try {
            const { data, error } = await supabaseClient
                .from('compras')
                .select('*, proveedores(nombre)')
                .order('created_at', { ascending: false })
                .limit(30);

            if (error) throw error;

            tbody.innerHTML = (data || []).length
                ? data.map(compra => `<tr>
                        <td>${new Date(compra.created_at).toLocaleString()}</td>
                        <td>${compra.proveedores ? escaparTexto(compra.proveedores.nombre) : '-'}</td>
                        <td>${escaparTexto(compra.numero_factura || '-')}</td>
                        <td>${escaparTexto(compra.notas || '-')}</td>
                        <td class="td-num">$${Number(compra.total || 0).toFixed(2)}</td>
                    </tr>`).join('')
                : '<tr><td colspan="5" class="empty">No hay compras</td></tr>';
        } catch (err) {
            tbody.innerHTML = '<tr><td colspan="5" class="empty">No se pudieron cargar las compras</td></tr>';
        }
    }

    function renderLineasCompra() {
        const tbody = document.getElementById('compraLineasBody');
        if (!tbody) return;

        const total = lineasCompra.reduce((suma, linea) => suma + linea.cantidad * linea.costo, 0);
        const totalEl = document.getElementById('compraTotal');
        if (totalEl) totalEl.textContent = '$' + total.toFixed(2);

        tbody.innerHTML = lineasCompra.length
            ? lineasCompra.map((linea, indice) => `<tr>
                    <td>${escaparTexto(linea.nombre)}</td>
                    <td class="td-num">${linea.cantidad}</td>
                    <td class="td-num">$${linea.costo.toFixed(2)}</td>
                    <td class="td-num">$${(linea.cantidad * linea.costo).toFixed(2)}</td>
                    <td><button class="btn-icon btn-danger" onclick="quitarLineaCompra(${indice})">🗑️</button></td>
                </tr>`).join('')
            : '<tr><td colspan="5" class="empty">Añade productos a la compra</td></tr>';
    }

    function mostrarInfoProductoCompra(producto) {
        const info = document.getElementById('compraProductoInfo');
        if (!info) return;

        if (!producto) {
            info.textContent = '';
            return;
        }

        info.textContent = `${producto.nombre} · stock actual: ${producto.stock} · precio compra: $${Number(producto.precio_compra || 0).toFixed(2)}`;
    }

    window.buscarProductoCompra = function () {
        const codigo = document.getElementById('compraCodigo').value.trim();
        if (!codigo) return;

        const producto = todosLosProductos.find(p => String(p.codigo) === codigo);
        if (!producto) return mostrarNotificacion('No hay ningún producto con ese código', 'error');

        const select = document.getElementById('compraProducto');
        if (select) select.value = String(producto.id);

        const costo = document.getElementById('compraCosto');
        if (costo) costo.value = Number(producto.precio_compra || 0);

        mostrarInfoProductoCompra(producto);

        const cantidad = document.getElementById('compraCantidad');
        if (cantidad) cantidad.focus();
    };

    window.agregarLineaCompra = function () {
        const select = document.getElementById('compraProducto');
        const producto = todosLosProductos.find(p => Number(p.id) === Number(select.value));

        if (!producto) return mostrarNotificacion('Elige un producto', 'error');

        const cantidad = parseInt(document.getElementById('compraCantidad').value);
        if (isNaN(cantidad) || cantidad < 1) return mostrarNotificacion('Escribe una cantidad válida', 'error');

        const costo = parseFloat(document.getElementById('compraCosto').value);
        const costoFinal = isNaN(costo) ? Number(producto.precio_compra || 0) : costo;

        const existente = lineasCompra.find(linea => linea.id === producto.id);
        if (existente) {
            existente.cantidad += cantidad;
            existente.costo = costoFinal;
        } else {
            lineasCompra.push({ id: producto.id, nombre: producto.nombre, cantidad, costo: costoFinal });
        }

        document.getElementById('compraCantidad').value = '';
        document.getElementById('compraCosto').value = '';
        document.getElementById('compraProducto').value = '';

        const codigoInput = document.getElementById('compraCodigo');
        if (codigoInput) codigoInput.value = '';
        mostrarInfoProductoCompra(null);

        renderLineasCompra();
    };

    window.quitarLineaCompra = function (indice) {
        lineasCompra.splice(indice, 1);
        renderLineasCompra();
    };

    window.guardarCompra = async function () {
        if (!lineasCompra.length) return mostrarNotificacion('Añade al menos un producto', 'error');

        const proveedor = document.getElementById('compraProveedor').value || null;
        const factura = document.getElementById('compraFactura').value.trim();
        const notas = document.getElementById('compraNotas').value.trim();

        const limpiarFormulario = () => {
            lineasCompra = [];
            renderLineasCompra();

            ['compraFactura', 'compraNotas', 'compraCantidad', 'compraCosto'].forEach(id => {
                const campo = document.getElementById(id);
                if (campo) campo.value = '';
            });
            const selProveedor = document.getElementById('compraProveedor');
            if (selProveedor) selProveedor.value = '';
        };

        const guardarOffline = async () => {
            await Offline.encolarOperacion({
                tipo: 'COMPRA',
                proveedor_id: proveedor,
                factura: factura || null,
                notas: notas || null,
                usuario: nombreUsuario(),
                items: lineasCompra.map(linea => ({ id: linea.id, cantidad: linea.cantidad, costo: linea.costo }))
            });

            for (const linea of lineasCompra) {
                await Offline.ajustarStock(linea.id, linea.cantidad);
            }

            mostrarNotificacion('Compra guardada sin conexión. Se sincronizará.', 'success');
            limpiarFormulario();
            cargarCompras();
            cargarProductosAdmin();
        };

        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && typeof Offline !== 'undefined') {
            return guardarOffline();
        }

        try {
            mostrarNotificacion('Guardando compra...', 'success');

            const { data, error } = await conTiempoLimite(
                supabaseClient.rpc('registrar_compra', {
                    p_proveedor_id: proveedor,
                    p_numero_factura: factura || null,
                    p_notas: notas || null,
                    p_usuario: nombreUsuario(),
                    p_items: lineasCompra.map(linea => ({ id: linea.id, cantidad: linea.cantidad, costo: linea.costo }))
                }),
                10000
            );

            if (error) throw error;

            mostrarNotificacion(`Compra #${data} registrada. Stock actualizado.`, 'success');

            limpiarFormulario();

            cargarCompras();
            cargarProductosAdmin();
            cargarCatalogoOffline();
        } catch (err) {
            const texto = String((err && err.message) || '');

            if (typeof Offline !== 'undefined' && /failed to fetch|network|load failed|tardó|timeout|fetch/i.test(texto)) {
                return guardarOffline();
            }

            mostrarNotificacion('No se pudo guardar. ' + mensajeError(err), 'error');
        }
    };

    const selCompraProducto = document.getElementById('compraProducto');
    if (selCompraProducto) {
        selCompraProducto.addEventListener('change', () => {
            const producto = todosLosProductos.find(p => Number(p.id) === Number(selCompraProducto.value));
            const costo = document.getElementById('compraCosto');
            if (producto && costo) costo.value = Number(producto.precio_compra || 0);
            mostrarInfoProductoCompra(producto);
        });
    }

    // ==================== USUARIOS Y CONTRASEÑAS ====================
    let usuarioEditandoId = null;
    let passwordUsuarioId = null;

    async function cargarUsuarios() {
        const tbody = document.getElementById('usuariosTableBody');
        if (!tbody) return;

        tbody.innerHTML = '<tr><td colspan="5" class="empty">Cargando...</td></tr>';

        try {
            const { data, error } = await supabaseClient
                .from('perfiles')
                .select('*')
                .order('nombre');

            if (error) throw error;

            const usuarios = data || [];
            const contador = document.getElementById('usuariosCount');
            if (contador) contador.textContent = `${usuarios.length} ${usuarios.length === 1 ? 'usuario' : 'usuarios'}`;

            tbody.innerHTML = usuarios.length
                ? usuarios.map(usuario => `<tr>
                        <td><b>${escaparTexto(usuario.nombre || '-')}</b></td>
                        <td>${escaparTexto(usuario.email || '-')}</td>
                        <td>${usuario.rol === 'ADMIN'
                            ? '<span class="badge-estado badge-emitida">Administrador</span>'
                            : '<span class="badge-estado" style="background:#e0e7ff;color:#3730a3;">Cajero</span>'}</td>
                        <td>${usuario.activo === false
                            ? '<span style="color:#b91c1c;font-weight:600;">Inactivo</span>'
                            : '<span style="color:#059669;font-weight:600;">Activo</span>'}</td>
                        <td class="td-acciones">
                            <button class="btn-icon btn-editar" title="Editar" onclick="abrirEditarUsuario('${usuario.id}')">✏️</button>
                            <button class="btn-icon btn-stock" title="Cambiar contraseña" onclick="abrirCambiarPassword('${usuario.id}')">🔑</button>
                        </td>
                    </tr>`).join('')
                : '<tr><td colspan="5" class="empty">No hay usuarios</td></tr>';
        } catch (err) {
            tbody.innerHTML = '<tr><td colspan="5" class="empty">Falta configurar los usuarios. Ejecuta sql/018 en Supabase.</td></tr>';
        }
    }

    window.abrirEditarUsuario = async function (id) {
        const { data, error } = await supabaseClient.from('perfiles').select('*').eq('id', id).single();
        if (error || !data) return mostrarNotificacion('No se pudo abrir el usuario', 'error');

        usuarioEditandoId = id;
        document.getElementById('usuarioNombre').value = data.nombre || '';
        document.getElementById('usuarioRol').value = data.rol || 'CAJERO';
        document.getElementById('usuarioActivo').checked = data.activo !== false;
        document.getElementById('modalUsuario').classList.remove('hidden');
    };

    window.cerrarModalUsuario = function () {
        document.getElementById('modalUsuario').classList.add('hidden');
        usuarioEditandoId = null;
    };

    window.guardarUsuario = async function () {
        if (!usuarioEditandoId) return;

        const nombre = document.getElementById('usuarioNombre').value.trim();
        const rol = document.getElementById('usuarioRol').value;
        const activo = document.getElementById('usuarioActivo').checked;

        if (!nombre) return mostrarNotificacion('Escribe el nombre', 'error');

        const esMiUsuario = window.usuarioActual && window.usuarioActual.id === usuarioEditandoId;
        if (esMiUsuario && !activo) return mostrarNotificacion('No puedes desactivar tu propio usuario', 'error');
        if (esMiUsuario && rol !== 'ADMIN') return mostrarNotificacion('No puedes quitarte el rol de administrador', 'error');

        try {
            const { error } = await supabaseClient
                .from('perfiles')
                .update({ nombre, rol, activo })
                .eq('id', usuarioEditandoId);

            if (error) throw error;

            if (esMiUsuario && window.usuarioActual) {
                window.usuarioActual.nombre = nombre;
                try { localStorage.setItem('smartpos_perfil', JSON.stringify(window.usuarioActual)); } catch (e) { /* sin espacio */ }
                const chip = document.getElementById('usuario-nombre');
                if (chip) chip.textContent = nombre;
            }

            mostrarNotificacion('Usuario actualizado', 'success');
            cerrarModalUsuario();
            cargarUsuarios();
        } catch (err) {
            mostrarNotificacion('No se pudo guardar. ' + mensajeError(err), 'error');
        }
    };

    window.abrirCambiarPassword = async function (id) {
        const { data } = await supabaseClient.from('perfiles').select('nombre, email').eq('id', id).single();

        passwordUsuarioId = id;
        document.getElementById('passwordUsuarioNombre').textContent = data
            ? `${data.nombre || ''} ${data.email ? '(' + data.email + ')' : ''}`
            : '';
        document.getElementById('passwordNueva').value = '';
        document.getElementById('passwordRepetir').value = '';
        document.getElementById('modalPassword').classList.remove('hidden');
    };

    window.cerrarModalPassword = function () {
        document.getElementById('modalPassword').classList.add('hidden');
        passwordUsuarioId = null;
    };

    window.guardarPassword = async function () {
        if (!passwordUsuarioId) return;

        const nueva = document.getElementById('passwordNueva').value;
        const repetir = document.getElementById('passwordRepetir').value;

        if (nueva.length < 6) return mostrarNotificacion('La contraseña debe tener al menos 6 caracteres', 'error');
        if (nueva !== repetir) return mostrarNotificacion('Las contraseñas no coinciden', 'error');

        try {
            const { error } = await supabaseClient.rpc('admin_cambiar_password', {
                p_user_id: passwordUsuarioId,
                p_password: nueva
            });

            if (error) throw error;

            mostrarNotificacion('Contraseña actualizada', 'success');
            cerrarModalPassword();
        } catch (err) {
            mostrarNotificacion(String(err.message || 'No se pudo cambiar la contraseña'), 'error');
        }
    };

    // ==================== SOLICITUDES / AVISOS ====================
    let solicitudes = [];
    let solicitudItems = [];
    let solicitudTicketId = null;
    let solicitudCantidades = {};
    let autorizacionActual = null;

    window.guardarCantidadSolicitud = function (productoId, valor) {
        solicitudCantidades[productoId] = valor;
    };

    function autorizacionValida(tipo) {
        return !!(autorizacionActual &&
            autorizacionActual.estado === 'ATENDIDA' &&
            autorizacionActual.tipo === tipo &&
            comprobanteActual &&
            String(autorizacionActual.venta_id) === String(comprobanteActual.id));
    }

    async function finalizarAutorizacion() {
        if (!autorizacionActual) return;

        const id = autorizacionActual.id;
        autorizacionActual = null;

        try {
            await supabaseClient.rpc('marcar_solicitud_ejecutada', { p_id: id });
        } catch (err) { /* opcional */ }

        cargarSolicitudes();

        if (!esAdminSolicitudes()) {
            cerrarAdmin();
        }
    }

    function esAdminSolicitudes() {
        return !!(window.usuarioActual && ['SUPER_ADMIN', 'ADMIN'].includes(window.usuarioActual.rol));
    }

    function actualizarBadgeSolicitudes() {
        const badge = document.getElementById('solicitudesBadge');
        if (!badge) return;

        const pendientes = solicitudes.filter(s => s.estado === 'PENDIENTE').length;
        badge.textContent = pendientes;
        badge.classList.toggle('hidden', pendientes === 0);
    }

    async function cargarSolicitudes() {
        if (!window.usuarioActual) return;

        try {
            let consulta = supabaseClient
                .from('solicitudes')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(40);

            if (!esAdminSolicitudes()) {
                consulta = consulta.eq('creada_por', window.usuarioActual.id);
            }

            const { data, error } = await consulta;
            if (error) throw error;

            solicitudes = data || [];
            renderSolicitudes();
            actualizarBadgeSolicitudes();
        } catch (err) {
            /* la tabla de solicitudes puede no existir todavía */
        }
    }

    function renderSolicitudes() {
        const contenedor = document.getElementById('solicitudesLista');
        if (!contenedor) return;

        const tipos = { DEVOLUCION: 'Devolución', ANULACION: 'Anulación', OTRO: 'Otro' };
        const estados = { PENDIENTE: 'Pendiente', ATENDIDA: 'Atendida', RECHAZADA: 'Rechazada', EJECUTADA: 'Ejecutada' };

        if (!solicitudes.length) {
            contenedor.innerHTML = '<p class="empty">Sin solicitudes</p>';
            return;
        }

        contenedor.innerHTML = solicitudes.map(solicitud => {
            const clase = String(solicitud.estado || '').toLowerCase();
            const ticket = solicitud.venta_id ? ` · Ticket #${String(solicitud.venta_id).padStart(6, '0')}` : '';
            const respuesta = solicitud.respuesta
                ? `<div class="sol-resp">${escaparTexto(solicitud.respuesta)}<br><small>— ${escaparTexto(solicitud.atendida_por || '')}</small></div>`
                : '';

            const itemsHtml = (solicitud.items && solicitud.items.length)
                ? `<div class="sol-items">${solicitud.items.map(item => `<div class="sol-item">
                        <span>${escaparTexto(item.nombre || '')}</span><b>${item.cantidad} u.</b>
                   </div>`).join('')}</div>`
                : '';

            const acciones = esAdminSolicitudes() && solicitud.estado === 'PENDIENTE'
                ? `<div class="sol-acciones">
                        <textarea id="solResp-${solicitud.id}" rows="1" placeholder="Respuesta para el cajero..."></textarea>
                        <button class="btn btn-success btn-sm" onclick="responderSolicitud(${solicitud.id}, 'ATENDIDA')">Atender</button>
                        <button class="btn btn-danger btn-sm" onclick="responderSolicitud(${solicitud.id}, 'RECHAZADA')">Rechazar</button>
                        ${solicitud.venta_id ? `<button class="btn btn-secondary btn-sm" onclick="verTicketSolicitud(${solicitud.id})">Ver ticket</button>` : ''}
                   </div>`
                : '';

            const puedeEjecutar = !esAdminSolicitudes() &&
                solicitud.estado === 'ATENDIDA' &&
                solicitud.venta_id &&
                (solicitud.tipo === 'DEVOLUCION' || solicitud.tipo === 'ANULACION');

            const botonEjecutar = puedeEjecutar
                ? `<div class="sol-acciones">
                        <button class="btn btn-success btn-sm" onclick="ejecutarSolicitud(${solicitud.id})">
                            ${solicitud.tipo === 'DEVOLUCION' ? 'Ejecutar devolución' : 'Ejecutar anulación'}
                        </button>
                   </div>`
                : '';

            return `<div class="sol-card ${clase}">
                <div class="sol-cab">
                    <b>${tipos[solicitud.tipo] || solicitud.tipo}${ticket}</b>
                    <span>${new Date(solicitud.created_at).toLocaleString()}</span>
                </div>
                <p class="sol-msg">${escaparTexto(solicitud.motivo || '')}</p>
                <div class="sol-cab">
                    <span>De: ${escaparTexto(solicitud.creada_por_nombre || '-')}</span>
                    <span>${estados[solicitud.estado] || solicitud.estado}</span>
                </div>
                ${respuesta}
                ${itemsHtml}
                ${acciones}
                ${botonEjecutar}
            </div>`;
        }).join('');
    }

    window.abrirSolicitudes = function () {
        const preview = document.getElementById('solTicketPreview');
        if (preview) preview.innerHTML = '';
        solicitudItems = [];
        solicitudTicketId = null;
        solicitudCantidades = {};

        document.getElementById('modalSolicitudes').classList.remove('hidden');
        cargarSolicitudes();
    };

    window.cerrarModalSolicitudes = function () {
        document.getElementById('modalSolicitudes').classList.add('hidden');
    };

    window.cargarTicketSolicitud = async function () {
        const contenedor = document.getElementById('solTicketPreview');
        if (!contenedor) return;

        const texto = document.getElementById('solTicket').value.trim();
        const numeros = texto.replace(/[^0-9]/g, '');

        if (!numeros) {
            contenedor.innerHTML = '';
            solicitudItems = [];
            solicitudTicketId = null;
            return;
        }

        if (document.getElementById('solTipo').value === 'OTRO') {
            contenedor.innerHTML = '';
            solicitudItems = [];
            solicitudTicketId = null;
            return;
        }

        contenedor.innerHTML = '<p class="empty">Cargando ticket...</p>';

        try {
            const { data: venta, error } = await supabaseClient
                .from('ventas')
                .select(`
                    id, estado,
                    venta_detalles ( *, productos (nombre, permite_devolucion) ),
                    devoluciones ( devolucion_detalles ( producto_id, cantidad ) )
                `)
                .eq('id', parseInt(numeros))
                .single();

            if (error || !venta) throw new Error('Ticket no encontrado');

            const devueltas = {};
            (venta.devoluciones || []).forEach(dev => {
                (dev.devolucion_detalles || []).forEach(x => {
                    devueltas[x.producto_id] = (devueltas[x.producto_id] || 0) + Number(x.cantidad || 0);
                });
            });

            const filas = (venta.venta_detalles || []).map(d => {
                const vendidas = Number(d.cantidad || 0);
                const devuelta = devueltas[d.producto_id] || 0;
                return {
                    producto_id: d.producto_id,
                    nombre: d.productos ? d.productos.nombre : 'Producto',
                    vendidas,
                    devuelta,
                    disponible: Math.max(0, vendidas - devuelta),
                    permite: !d.productos || d.productos.permite_devolucion !== false
                };
            });

            const idTicket = parseInt(numeros);
            if (String(solicitudTicketId) !== String(idTicket)) solicitudCantidades = {};

            solicitudItems = filas;
            solicitudTicketId = idTicket;

            if (!filas.length) {
                contenedor.innerHTML = '<p class="empty">Este ticket no tiene productos</p>';
                return;
            }

            const esAnulacion = document.getElementById('solTipo').value === 'ANULACION';

            contenedor.innerHTML = `<table>
                <thead><tr><th>Producto</th><th>Vendidas</th><th>Devueltas</th><th>${esAnulacion ? 'Se anula' : 'Devolver'}</th></tr></thead>
                <tbody>${filas.map(f => `<tr>
                    <td>${escaparTexto(f.nombre)}${f.permite ? '' : ' <small>(no devolvible)</small>'}</td>
                    <td>${f.vendidas}</td>
                    <td>${f.devuelta}</td>
                    <td>${esAnulacion
                        ? `<b>${f.vendidas}</b>`
                        : (f.permite && f.disponible > 0
                            ? `<input type="number" class="sol-qty" data-id="${f.producto_id}" data-max="${f.disponible}" min="0" max="${f.disponible}" value="${solicitudCantidades[f.producto_id] || ''}" placeholder="0" oninput="guardarCantidadSolicitud('${f.producto_id}', this.value)">`
                            : '<span style="color:#94a3b8;">—</span>')}</td>
                </tr>`).join('')}</tbody>
            </table>
            <p class="sol-ayuda" style="margin:8px 0 0;">${esAnulacion
                ? 'Se anulará la venta completa.'
                : 'Indica cuántas unidades quieres devolver.'}</p>`;
        } catch (err) {
            contenedor.innerHTML = '<p class="empty">Ticket no encontrado</p>';
            solicitudItems = [];
            solicitudTicketId = null;
        }
    };
    window.enviarSolicitud = async function () {
        if (!window.usuarioActual) return;

        const tipo = document.getElementById('solTipo').value;
        const mensaje = document.getElementById('solMensaje').value.trim();
        const ticket = document.getElementById('solTicket').value.trim();

        if (!mensaje) return mostrarNotificacion('Escribe qué necesitas', 'error');

        const numeros = ticket.replace(/[^0-9]/g, '');
        const ventaId = numeros ? parseInt(numeros) : null;

        if (tipo !== 'OTRO' && !ventaId) {
            return mostrarNotificacion('Escribe el número del ticket', 'error');
        }

        if (tipo !== 'OTRO') {
            const previewListo = document.querySelector('#solTicketPreview table') &&
                String(solicitudTicketId) === String(ventaId);

            if (!previewListo) {
                await cargarTicketSolicitud();
            }
        }

        let items = [];

        if (tipo === 'ANULACION') {
            items = solicitudItems.map(fila => ({
                producto_id: fila.producto_id,
                nombre: fila.nombre,
                cantidad: fila.vendidas
            }));
        } else if (tipo === 'DEVOLUCION') {
            document.querySelectorAll('#solTicketPreview .sol-qty').forEach(input => {
                const cantidad = parseInt(input.value) || 0;
                if (cantidad <= 0) return;

                const fila = solicitudItems.find(f => String(f.producto_id) === String(input.dataset.id));
                if (fila) {
                    items.push({
                        producto_id: fila.producto_id,
                        nombre: fila.nombre,
                        cantidad: Math.min(cantidad, Number(input.dataset.max) || cantidad)
                    });
                }
            });

            if (!items.length) {
                return mostrarNotificacion('Indica cuántas unidades quieres devolver', 'error');
            }
        }

        try {
            const { error } = await supabaseClient.from('solicitudes').insert([{
                tipo,
                venta_id: ventaId,
                motivo: mensaje,
                items,
                creada_por: window.usuarioActual.id,
                creada_por_nombre: nombreUsuario()
            }]);

            if (error) throw error;

            document.getElementById('solMensaje').value = '';
            document.getElementById('solTicket').value = '';
            document.getElementById('solTicketPreview').innerHTML = '';
            solicitudItems = [];
            solicitudTicketId = null;
            solicitudCantidades = {};

            mostrarNotificacion('Solicitud enviada al administrador', 'success');
            cargarSolicitudes();
        } catch (err) {
            mostrarNotificacion('No se pudo enviar. ' + mensajeError(err), 'error');
        }
    };

    window.responderSolicitud = async function (id, estado) {
        const campo = document.getElementById('solResp-' + id);
        const respuesta = campo ? campo.value.trim() : '';

        try {
            const { error } = await supabaseClient
                .from('solicitudes')
                .update({
                    estado,
                    respuesta: respuesta || (estado === 'ATENDIDA' ? 'Autorizado' : 'No autorizado'),
                    atendida_por: nombreUsuario(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', id);

            if (error) throw error;

            mostrarNotificacion(estado === 'ATENDIDA' ? 'Solicitud atendida' : 'Solicitud rechazada', 'success');
            cargarSolicitudes();
        } catch (err) {
            mostrarNotificacion('No se pudo responder. ' + mensajeError(err), 'error');
        }
    };

    window.verTicketSolicitud = function (id) {
        const solicitud = solicitudes.find(s => s.id === id);
        if (!solicitud || !solicitud.venta_id) return;

        cerrarModalSolicitudes();
        abrirAdmin();
        cambiarTab('tab-comprobantes');

        const input = document.getElementById('searchTicket');
        if (input) {
            input.value = 'T-' + String(solicitud.venta_id).padStart(6, '0');
            buscarComprobante();
        }
    };

    window.ejecutarSolicitud = function (id) {
        const solicitud = solicitudes.find(s => s.id === id);
        if (!solicitud || !solicitud.venta_id) return;

        autorizacionActual = solicitud;
        cerrarModalSolicitudes();

        abrirAdmin();
        cambiarTab('tab-comprobantes');

        const input = document.getElementById('searchTicket');
        if (input) {
            input.value = 'T-' + String(solicitud.venta_id).padStart(6, '0');
            buscarComprobante();
        }

        mostrarNotificacion('Autorización abierta: pulsa "Devolver productos" o "Anular"', 'success');
    };

    function iniciarSolicitudesRealtime() {
        if (!window.usuarioActual) return;

        supabaseClient
            .channel('solicitudes-rt')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'solicitudes' }, (payload) => {
                cargarSolicitudes();

                if (esAdminSolicitudes() && payload.eventType === 'INSERT' &&
                    payload.new && payload.new.creada_por !== window.usuarioActual.id) {
                    mostrarNotificacion('🔔 ' + (payload.new.creada_por_nombre || 'Un usuario') + ': ' + (payload.new.motivo || 'nueva solicitud'), 'success');
                }
            })
            .subscribe();
    }

    let temporizadorProductos = null;

    function recargarProductosRealtime() {
        clearTimeout(temporizadorProductos);

        temporizadorProductos = setTimeout(async () => {
            await cargarCatalogoOffline();
            cargarAvisoStock();

            if (document.getElementById('productTableBody')) {
                cargarProductosAdmin();
            }
        }, 800);
    }

    function iniciarProductosRealtime() {
        if (!window.usuarioActual) return;

        supabaseClient
            .channel('productos-rt')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'productos' }, recargarProductosRealtime)
            .subscribe();
    }

    // ==================== AVISOS DE INVENTARIO ====================
    async function cargarAvisoStock() {
        try {
            const { data, error } = await supabaseClient
                .from('productos')
                .select('id,nombre,stock,stock_minimo,fecha_vencimiento')
                .eq('activo', true);

            if (error) throw error;

            const productos = data || [];
            window.productosAviso = productos;

            const hoy = new Date();
            hoy.setHours(0, 0, 0, 0);
            const limite = new Date(hoy);
            limite.setDate(limite.getDate() + 30);

            const bajos = productos.filter(p => Number(p.stock || 0) <= Number(p.stock_minimo || 0));
            const porVencer = productos.filter(p => {
                if (!p.fecha_vencimiento) return false;
                if (Number(p.stock || 0) <= 0) return false;
                return new Date(p.fecha_vencimiento + 'T00:00:00') <= limite;
            });

            const aviso = document.getElementById('stockAviso');
            const texto = document.getElementById('stockAvisoTexto');
            if (!aviso || !texto) return;

            if (!bajos.length && !porVencer.length) {
                aviso.classList.add('hidden');
                return;
            }

            const partes = [];
            if (bajos.length) partes.push(`${bajos.length} con stock bajo`);
            if (porVencer.length) partes.push(`${porVencer.length} por vencer`);

            texto.textContent = partes.join(' · ');
            aviso.classList.remove('hidden');
        } catch (err) {
            /* sin conexión: no se muestra el aviso */
        }
    }

    window.abrirAvisoStock = async function () {
        await cargarAvisoStock();

        const productos = window.productosAviso || [];
        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);
        const limite = new Date(hoy);
        limite.setDate(limite.getDate() + 30);

        const bajos = productos.filter(p => Number(p.stock || 0) <= Number(p.stock_minimo || 0));
        const porVencer = productos.filter(p => {
            if (!p.fecha_vencimiento) return false;
            if (Number(p.stock || 0) <= 0) return false;
            return new Date(p.fecha_vencimiento + 'T00:00:00') <= limite;
        });

        document.getElementById('avisoStockLista').innerHTML = bajos.length
            ? bajos.map(p => `<div class="aviso-item"><span>${escaparTexto(p.nombre)}</span><b>${p.stock} / mín ${p.stock_minimo || 0}</b></div>`).join('')
            : '<p class="empty">Sin productos con stock bajo</p>';

        document.getElementById('avisoVenceLista').innerHTML = porVencer.length
            ? porVencer.map(p => {
                const fecha = new Date(p.fecha_vencimiento + 'T00:00:00');
                const dias = Math.ceil((fecha - hoy) / 86400000);
                const fechaTexto = fecha.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
                const texto = dias < 0
                    ? `vencido hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`
                    : (dias === 0 ? 'vence hoy' : (dias === 1 ? 'vence mañana' : `en ${dias} días`));

                return `<div class="aviso-item ${dias < 0 ? 'vencido' : ''}"><span>${escaparTexto(p.nombre)}</span><b>${fechaTexto} · ${texto}</b></div>`;
            }).join('')
            : '<p class="empty">Sin vencimientos próximos</p>';

        document.getElementById('modalAvisoStock').classList.remove('hidden');
    };

    window.cerrarAvisoStock = function () {
        document.getElementById('modalAvisoStock').classList.add('hidden');
    };

    // ==================== CLIENTES EN LA VENTA ====================
    function llenarSelectClientesVenta() {
        const select = document.getElementById('cobroCliente');
        if (!select) return;

        const elegido = select.value;
        select.innerHTML = '<option value="">Consumidor final</option>' +
            listaClientesVenta.map(c => `<option value="${c.id}">${escaparTexto(c.nombre)}</option>`).join('');
        select.value = elegido;
    }

    async function cargarClientesVenta() {
        try {
            const { data, error } = await supabaseClient
                .from('clientes')
                .select('id, nombre')
                .order('nombre');

            if (error) throw error;

            listaClientesVenta = data || [];
            if (typeof Offline !== 'undefined') Offline.guardarDatos('clientes', listaClientesVenta);
        } catch (err) {
            if (typeof Offline !== 'undefined') {
                const guardados = await Offline.obtenerDatos('clientes');
                if (guardados) listaClientesVenta = guardados;
            }
        }

        llenarSelectClientesVenta();
    }

    // ==================== GESTIÓN DE CLIENTES ====================
    window.guardarCliente = async function() {
        const tipo_documento_id = document.getElementById('cliTipoDoc').value || null, doc = document.getElementById('cliDoc').value.trim();
        const nombre = document.getElementById('cliNombre').value.trim(), tel = document.getElementById('cliTelefono').value.trim(), dir = document.getElementById('cliDireccion').value.trim();

        if (!doc || !nombre) return mostrarNotificacion('Doc y Nombre obligatorios', 'error');

        const datos = { tipo_documento_id, numero_documento: doc, nombre, telefono: tel, direccion: dir };

        const guardarOffline = async () => {
            const tempId = -Date.now();

            await Offline.encolarOperacion({ tipo: 'CLIENTE_CREAR', tempId, datos });

            listaClientesVenta.push({ id: tempId, nombre });
            await Offline.guardarDatos('clientes', listaClientesVenta);

            const administracion = (await Offline.obtenerDatos('clientes_admin')) || [];
            administracion.push({ ...datos, id: tempId, pendiente_sync: true });
            await Offline.guardarDatos('clientes_admin', administracion);

            limpiarFormularios();
            cargarClientes();
            mostrarNotificacion('Cliente guardado sin conexión. Se sincronizará.', 'success');
        };

        if ((typeof navigator !== 'undefined' && navigator.onLine === false) && typeof Offline !== 'undefined') {
            return guardarOffline();
        }

        try {
            const { error } = await conTiempoLimite(
                supabaseClient.from('clientes').insert([datos]),
                7000
            );

            if (error) throw error;

            mostrarNotificacion('Cliente añadido', 'success');
            limpiarFormularios();
            cargarClientes();
            cargarClientesVenta();
        } catch (err) {
            const texto = String((err && err.message) || '');

            if (typeof Offline !== 'undefined' && /failed to fetch|network|load failed|tardó|timeout|fetch/i.test(texto)) {
                return guardarOffline();
            }

            mostrarNotificacion('Error (¿Doc duplicado?)', 'error');
        }
    };

    async function cargarClientes() {
        const tbody = document.getElementById('clientesTableBody');
        if (!tbody) return;

        const pintar = (lista) => {
            tbody.innerHTML = (lista || []).length
                ? lista.map(c => `<tr>
                        <td>${c.tipos_documento ? c.tipos_documento.abreviatura : '-'} ${c.numero_documento}</td>
                        <td>${escaparTexto(c.nombre)}${c.pendiente_sync ? ' <span class="badge-retirar" style="background:#fef3c7;color:#92400e;">Pendiente</span>' : ''}</td>
                        <td>${c.telefono || '-'}</td>
                        <td>${c.direccion || '-'}</td>
                        <td><button class="btn-icon btn-danger" onclick="eliminarCliente(${c.id})">🗑️</button></td>
                    </tr>`).join('')
                : '<tr><td colspan="5" class="empty">No hay clientes guardados</td></tr>';
        };

        try {
            const { data, error } = await conTiempoLimite(
                supabaseClient.from('clientes').select('*, tipos_documento(abreviatura)').order('nombre'),
                8000
            );

            if (error) throw error;

            if (typeof Offline !== 'undefined') Offline.guardarDatos('clientes_admin', data || []);
            pintar(data || []);
        } catch (err) {
            const cache = (typeof Offline !== 'undefined') ? await Offline.obtenerDatos('clientes_admin') : null;
            pintar(cache || []);
        }
    }
    window.eliminarCliente = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar cliente',
            mensaje: 'Se va a eliminar este cliente. Esta acción no se puede deshacer.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('clientes', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Cliente eliminado', 'success');
        cargarClientes();
    };

    // ==================== GESTIÓN DE PROVEEDORES ====================
    window.guardarProveedor = async function() {
        const tipo_documento_id = document.getElementById('provTipoDoc').value || null, doc = document.getElementById('provDoc').value.trim();
        const nombre = document.getElementById('provNombre').value.trim(), tel = document.getElementById('provTelefono').value.trim(), contacto = document.getElementById('provContacto').value.trim();
        
        if (!doc || !nombre) return mostrarNotificacion('Doc y Razón Social obligatorios', 'error');
        
        const { error } = await supabaseClient.from('proveedores').insert([{ tipo_documento_id, numero_documento: doc, nombre, telefono: tel, contacto }]);
        
        if (error) return mostrarNotificacion('Error (¿Doc duplicado?)', 'error');
        mostrarNotificacion('Proveedor añadido', 'success'); limpiarFormularios(); cargarProveedores(); cargarDatosIniciales();
    };

    async function cargarProveedores() {
        const tbody = document.getElementById('proveedoresTableBody');
        const { data } = await supabaseClient.from('proveedores').select('*, tipos_documento(abreviatura)').order('nombre');
        tbody.innerHTML = data.map(p => `<tr><td>${p.tipos_documento ? p.tipos_documento.abreviatura : '-'} ${p.numero_documento}</td><td>${p.nombre}</td><td>${p.contacto || '-'}</td><td>${p.telefono || '-'}</td><td><button class="btn-icon btn-danger" onclick="eliminarProveedor(${p.id})">🗑️</button></td></tr>`).join('');
    }
    window.eliminarProveedor = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar proveedor',
            mensaje: 'Se va a eliminar este proveedor. Esta acción no se puede deshacer.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('proveedores', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Proveedor eliminado', 'success');
        cargarProveedores();
        cargarDatosIniciales();
    };

    // ==================== AJUSTES ====================
    window.guardarCategoria = async function() { 
        const nombre = document.getElementById('newCatNombre').value.trim(); 
        if (!nombre) return; 
        await supabaseClient.from('categorias').insert([{ nombre }]); 
        document.getElementById('newCatNombre').value = ''; 
        mostrarNotificacion('Categoría añadida', 'success');
        cargarAjustes(); 
        cargarDatosIniciales(); 
    };
    window.eliminarCategoria = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar categoría',
            mensaje: 'Los productos de esta categoría quedarán sin categoría.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('categorias', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Categoría eliminada', 'success');
        cargarAjustes();
        cargarDatosIniciales();
    };

    window.guardarSubcategoria = async function() {
        const categoria_id = document.getElementById('newSubCatPadre').value;
        const nombre = document.getElementById('newSubCatNombre').value.trim();
        if (!categoria_id || !nombre) return mostrarNotificacion('Selecciona categoría y escribe nombre', 'error');
        const { error } = await supabaseClient.from('subcategorias').insert([{ categoria_id, nombre }]);
        if (error) return mostrarNotificacion('Error (¿Ya existe?)', 'error');
        document.getElementById('newSubCatNombre').value = '';
        mostrarNotificacion('Subcategoría añadida', 'success');
        cargarAjustes();
    };
    window.eliminarSubcategoria = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar subcategoría',
            mensaje: 'Esta acción no se puede deshacer.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('subcategorias', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Subcategoría eliminada', 'success');
        cargarAjustes();
    };

    window.guardarUbicacion = async function() { 
        const nombre = document.getElementById('newUbicNombre').value.trim(); 
        if (!nombre) return; 
        await supabaseClient.from('ubicaciones').insert([{ nombre }]); 
        document.getElementById('newUbicNombre').value = ''; 
        cargarAjustes(); cargarDatosIniciales(); 
    };
    window.eliminarUbicacion = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar ubicación',
            mensaje: 'Los productos de esta ubicación quedarán sin ubicación.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('ubicaciones', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Ubicación eliminada', 'success');
        cargarAjustes();
        cargarDatosIniciales();
    };

    window.guardarUMedida = async function() { 
        const nombre = document.getElementById('newUMedNombre').value.trim(), abrev = document.getElementById('newUMedAbrev').value.trim().toUpperCase(); 
        if (!nombre || !abrev) return mostrarNotificacion('Campos obligatorios', 'error'); 
        const { error } = await supabaseClient.from('unidades_medida').insert([{ nombre, abreviatura: abrev }]); 
        if (error) return mostrarNotificacion('Error (¿Ya existe?)', 'error'); 
        document.getElementById('newUMedNombre').value = ''; document.getElementById('newUMedAbrev').value = ''; 
        mostrarNotificacion('Unidad añadida', 'success'); cargarAjustes(); cargarDatosIniciales(); 
    };
    window.eliminarUMedida = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar unidad de medida',
            mensaje: 'Los productos con esta medida quedarán sin medida.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('unidades_medida', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Unidad eliminada', 'success');
        cargarAjustes();
        cargarDatosIniciales();
    };

    window.guardarTipoDoc = async function() { 
        const nombre = document.getElementById('newTipoDocNombre').value.trim(), abrev = document.getElementById('newTipoDocAbrev').value.trim().toUpperCase(); 
        if (!nombre || !abrev) return mostrarNotificacion('Campos obligatorios', 'error'); 
        const { error } = await supabaseClient.from('tipos_documento').insert([{ nombre, abreviatura: abrev }]); 
        if (error) return mostrarNotificacion('Error (¿Ya existe?)', 'error'); 
        document.getElementById('newTipoDocNombre').value = ''; document.getElementById('newTipoDocAbrev').value = ''; 
        mostrarNotificacion('Tipo añadido', 'success'); cargarAjustes(); cargarDatosIniciales(); 
    };
    window.eliminarTipoDoc = async function (id) {
        const confirmado = await abrirConfirmacion({
            titulo: 'Eliminar tipo de documento',
            mensaje: 'Esta acción no se puede deshacer.',
            boton: 'Eliminar',
            peligro: true
        });
        if (!confirmado) return;

        const resultado = await borrarRegistro('tipos_documento', id);
        if (!resultado.ok) return mostrarNotificacion('No se pudo eliminar. ' + resultado.mensaje, 'error');
        mostrarNotificacion('Tipo de documento eliminado', 'success');
        cargarAjustes();
        cargarDatosIniciales();
    };

    async function cargarAjustes() {
        cargarConfiguracion();

        let cats = [], subcats = [], ubis = [], umeds = [], tipos = [];

        try {
            const respuestas = await Promise.all([
                supabaseClient.from('categorias').select('*').order('nombre'),
                supabaseClient.from('subcategorias').select('*').order('nombre'),
                supabaseClient.from('ubicaciones').select('*').order('nombre'),
                supabaseClient.from('unidades_medida').select('*').order('nombre'),
                supabaseClient.from('tipos_documento').select('*').order('abreviatura')
            ]);

            const conError = respuestas.find(respuesta => respuesta.error);
            if (conError) throw conError.error;

            cats = respuestas[0].data || [];
            subcats = respuestas[1].data || [];
            ubis = respuestas[2].data || [];
            umeds = respuestas[3].data || [];
            tipos = respuestas[4].data || [];

            if (typeof Offline !== 'undefined') {
                Offline.guardarDatos('subcategorias', subcats);
            }
        } catch (err) {
            // Sin conexión: se usa lo guardado en el navegador
            if (typeof Offline !== 'undefined') {
                const cache = await Offline.obtenerDatos('catalogos');
                if (cache) {
                    cats = cache.categorias || [];
                    ubis = cache.ubicaciones || [];
                    umeds = cache.unidades || [];
                    tipos = cache.tipos || [];
                }

                const subGuardadas = await Offline.obtenerDatos('subcategorias');
                if (subGuardadas) subcats = subGuardadas;
            }
        }

        const nombreCategoria = id => (cats.find(c => String(c.id) === String(id)) || {}).nombre || '-';

        const listaCategoriasEl = document.getElementById('listaCategorias');
        if (listaCategoriasEl) {
            listaCategoriasEl.innerHTML = cats.map(c => `<li>${c.nombre} <button onclick="eliminarCategoria(${c.id})" class="btn-eliminar">X</button></li>`).join('');
        }

        const selCatPadre = document.getElementById('newSubCatPadre');
        if (selCatPadre) selCatPadre.innerHTML = '<option value="">Seleccione categoría...</option>' + cats.map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');

        const listaSubcategoriasEl = document.getElementById('listaSubcategorias');
        if (listaSubcategoriasEl) {
            listaSubcategoriasEl.innerHTML = subcats.map(s => {
                const categoria = s.categorias ? s.categorias.nombre : nombreCategoria(s.categoria_id);
                return `<li><span><b>${categoria}</b> > ${s.nombre}</span> <button onclick="eliminarSubcategoria(${s.id})" class="btn-eliminar">X</button></li>`;
            }).join('');
        }

        const listaUbicacionesEl = document.getElementById('listaUbicaciones');
        if (listaUbicacionesEl) {
            listaUbicacionesEl.innerHTML = ubis.map(u => `<li>${u.nombre} <button onclick="eliminarUbicacion(${u.id})" class="btn-eliminar">X</button></li>`).join('');
        }

        const listaUMedidasEl = document.getElementById('listaUMedidas');
        if (listaUMedidasEl) {
            listaUMedidasEl.innerHTML = umeds.map(u => `<li>${u.abreviatura} - ${u.nombre} <button onclick="eliminarUMedida(${u.id})" class="btn-eliminar">X</button></li>`).join('');
        }

        const listaTiposDocEl = document.getElementById('listaTiposDoc');
        if (listaTiposDocEl) {
            listaTiposDocEl.innerHTML = tipos.map(t => `<li>${t.abreviatura} - ${t.nombre} <button onclick="eliminarTipoDoc(${t.id})" class="btn-eliminar">X</button></li>`).join('');
        }
    }

    // ==================== EXCEL (IMPORTAR / EXPORTAR) ====================
    window.descargarPlantillaExcel = function() { 
        try { 
            const data = [{ 'Codigo': '8480013525103', 'Nombre': 'Leche Entera 1L', 'Precio': 2.50, 'Stock': 50 }]; 
            const ws = XLSX.utils.json_to_sheet(data); 
            ws['!cols'] = [{ wch: 25 }, { wch: 35 }, { wch: 12 }, { wch: 12 }]; 
            for (let cell in ws) { if (cell.startsWith('A')) { ws[cell].t = 's'; ws[cell].z = '@'; } } 
            const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Productos"); 
            XLSX.writeFile(wb, "Plantilla_SmartPOS.xlsx"); 
        } catch (err) { mostrarNotificacion('Error', 'error'); } 
    };
    
    window.exportarProductosExcel = async function() { 
        const { data, error } = await supabaseClient.from('productos').select('codigo, nombre, precio, stock'); 
        if (error || !data.length) return mostrarNotificacion('No hay productos', 'error'); 
        const ws = XLSX.utils.json_to_sheet(data); 
        const wb = XLSX.utils.book_new(); 
        XLSX.utils.book_append_sheet(wb, ws, "Productos"); 
        XLSX.writeFile(wb, "Inventario_SmartPOS.xlsx"); 
    };
    
    window.importarProductosExcel = function(event) { 
        const file = event.target.files[0]; if (!file) return; 
        const reader = new FileReader(); 
        reader.onload = async (e) => { 
            try { 
                const data = new Uint8Array(e.target.result); 
                const workbook = XLSX.read(data, { type: 'array' }); 
                const json = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]); 
                const cleanJson = json.map(row => { 
                    const cleanRow = {}; 
                    for (let key in row) { 
                        const cleanKey = key.trim().replace(/^\uFEFF/, '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); 
                        cleanRow[cleanKey] = row[key]; 
                    } return cleanRow; 
                }); 
                const productos = cleanJson.map(row => { 
                    const codigo = String(row['codigo'] || '').trim(); 
                    const nombre = String(row['nombre'] || row['producto'] || '').trim(); 
                    const precio = parseFloat(String(row['precio'] || '0').replace(',', '.')) || 0; 
                    const stock = parseInt(row['stock'] || 0) || 0; 
                    if (!codigo || !nombre) return null; 
                    return { codigo, nombre, precio, stock }; 
                }).filter(p => p !== null); 
                if (productos.length === 0) return mostrarNotificacion('Datos inválidos', 'error'); 
                await supabaseClient.from('productos').upsert(productos, { onConflict: 'codigo' }); 
                mostrarNotificacion(`¡${productos.length} cargados!`, 'success'); 
                event.target.value = ''; 
                cargarProductosAdmin(); 
            } catch (err) { mostrarNotificacion('Error al leer archivo', 'error'); } 
        }; 
        reader.readAsArrayBuffer(file); 
    };

    window.abrirGeneradorEtiquetas = function() { window.open('modulos/etiquetas/index.html', '_blank'); };

    // ==================== NOTIFICACIONES ====================
    function mostrarNotificacion(mensaje, tipo) {
        let toast = document.getElementById('smartpos-toast'); if (toast) toast.remove();
        toast = document.createElement('div'); toast.id = 'smartpos-toast'; 
        toast.className = `toast ${tipo === 'error' ? 'toast-error' : 'toast-success'}`; 
        toast.textContent = mensaje;
        document.body.appendChild(toast); 
        // La clase "show" es la que hace visible el toast (la animación arranca en opacity 0)
        requestAnimationFrame(() => toast.classList.add('show'));
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, tipo === 'error' ? 6000 : 3000);
    }
    // Disponible para los demás módulos (ventas.js, realtime.js, etc.)
    window.mostrarNotificacion = mostrarNotificacion;

    // ==================== DIÁLOGO DE CONFIRMACIÓN ====================
    let resolverConfirmacion = null;

    function abrirConfirmacion(opciones) {
        return new Promise((resolver) => {
            resolverConfirmacion = resolver;

            document.getElementById('confirmTitulo').textContent = opciones.titulo || '¿Seguro?';
            document.getElementById('confirmMensaje').textContent = opciones.mensaje || '';

            const boton = document.getElementById('confirmAceptar');
            boton.textContent = opciones.boton || 'Aceptar';
            boton.className = 'btn ' + (opciones.peligro ? 'btn-danger' : 'btn-primary');

            document.getElementById('modalConfirmar').classList.remove('hidden');
        });
    }

    window.cerrarConfirmacion = function (resultado) {
        document.getElementById('modalConfirmar').classList.add('hidden');

        const resolver = resolverConfirmacion;
        resolverConfirmacion = null;
        if (resolver) resolver(!!resultado);
    };

    document.addEventListener('keydown', (evento) => {
        if (evento.key === 'Escape' && resolverConfirmacion) window.cerrarConfirmacion(false);
    });


        // ==================== MÓDULO DE COMPROBANTES Y DEVOLUCIONES ====================
    let comprobanteActual = null; // Guarda la venta cargada actualmente

       window.buscarComprobante = async function() {
        const query = document.getElementById('searchTicket').value.trim().toUpperCase();
        if (!query) return mostrarNotificacion('Escribe el número del ticket o escanéalo', 'error');

        const idLimpio = query.replace(/[^0-9]/g, ''); 
        if (!idLimpio) return mostrarNotificacion('Ese número no es un ticket', 'error');

        try {
            mostrarNotificacion('Buscando...', 'success');
            
            // Hacemos una sola consulta trayendo la venta, sus productos y sus devoluciones
            const consultar = (camposProducto) => supabaseClient
                .from('ventas')
                .select(`
                    *,
                    venta_detalles (
                        *,
                        productos (${camposProducto})
                    ),
                    devoluciones (
                        devolucion_detalles (
                            producto_id,
                            cantidad
                        )
                    )
                `)
                .eq('id', parseInt(idLimpio))
                .single();

            const respuesta = await consultar('nombre, aplica_iva, permite_devolucion');
            let venta = respuesta.data;
            let ventaError = respuesta.error;

            // Compatibilidad: si aún no existe la columna permite_devolucion, se consulta sin ella
            if (ventaError && /permite_devolucion/i.test(String(ventaError.message || ''))) {
                const alternativa = await consultar('nombre, aplica_iva');
                venta = alternativa.data;
                ventaError = alternativa.error;
            }

            if (ventaError || !venta) throw new Error('Ticket no encontrado');

            // Procesamos las devoluciones para saber cuánto se ha devuelto de cada producto
            const devueltosMap = {};
            if (venta.devoluciones && venta.devoluciones.length > 0) {
                venta.devoluciones.forEach(dev => {
                    if (dev.devolucion_detalles) {
                        dev.devolucion_detalles.forEach(det => {
                            devueltosMap[det.producto_id] = (devueltosMap[det.producto_id] || 0) + det.cantidad;
                        });
                    }
                });
            }

            // Asignamos las cantidades disponibles
            (venta.venta_detalles || []).forEach(det => {
                det.cantidad_devuelta = devueltosMap[det.producto_id] || 0;
                const permite = !det.productos || det.productos.permite_devolucion !== false;
                det.permite_devolucion = permite;
                det.cantidad_disponible = permite ? det.cantidad - det.cantidad_devuelta : 0;
            });

            // Renombramos la propiedad para que el resto del código funcione igual
            venta.detalles = venta.venta_detalles || [];

            comprobanteActual = venta;
            renderizarComprobante();

        } catch (err) {
            document.getElementById('ticketResultado').classList.add('hidden');
            mostrarNotificacion(err.message, 'error');
        }
    };
    window.imprimirComprobanteActual = function () {
        if (!comprobanteActual) return;

        const v = comprobanteActual;
        const hayDevoluciones = (v.detalles || []).some(d => Number(d.cantidad_devuelta || 0) > 0);
        const anulada = String(v.estado || '').toUpperCase() === 'ANULADA' ||
            ((v.detalles || []).length > 0 && (v.detalles || []).every(d => Number(d.cantidad_devuelta || 0) >= Number(d.cantidad)));

        const items = (v.detalles || []).map(d => {
            const precio = Number(d.precio_unitario || 0);
            const devuelta = anulada ? 0 : Number(d.cantidad_devuelta || 0);
            const cantidad = anulada
                ? Number(d.cantidad || 0)
                : Math.max(0, Number(d.cantidad || 0) - devuelta);

            return {
                nombre: d.productos ? d.productos.nombre : 'Producto eliminado',
                cantidad,
                precio,
                total: precio * cantidad
            };
        }).filter(item => item.cantidad > 0);

        const base = items.reduce((suma, item) => suma + item.total, 0);
        const total = anulada ? 0 : Number(v.total || 0);
        const descuento = Number(v.descuento || 0);
        const iva = anulada ? 0 : Math.max(0, total - base + descuento);

        if (typeof moduloTicket === 'undefined') {
            return mostrarNotificacion('El ticket aún no está listo', 'error');
        }

        moduloTicket.mostrar({
            id: v.id,
            usuario: v.usuario || '-',
            fecha: v.created_at,
            items,
            subtotal: base,
            iva,
            total,
            metodo_pago: v.metodo_pago,
            monto_recibido: v.monto_recibido,
            vuelto: v.vuelto,
            descuento,
            cliente: v.cliente_nombre,
            tipo_comprobante: v.tipo_comprobante,
            aviso: anulada ? 'VENTA ANULADA' : (hayDevoluciones ? 'TICKET ACTUALIZADO · DEVOLUCIÓN APLICADA' : '')
        });
    };

    function renderizarComprobante() {
        const v = comprobanteActual;
        document.getElementById('ticketResultado').classList.remove('hidden');
        document.getElementById('tk-titulo').textContent = 'Ticket #' + String(v.id).padStart(6, '0');

        // Si la venta está anulada o ya se devolvió todo, todo volvió al inventario
        const todoDevuelto = (v.detalles || []).length > 0 &&
            (v.detalles || []).every(d => Number(d.cantidad_devuelta || 0) >= Number(d.cantidad));
        const anulada = v.estado === 'ANULADA' || todoDevuelto;
        const totalVenta = anulada ? 0 : Number(v.total);

        // Importe devuelto (con IVA) según las líneas devueltas
        const devuelto = (v.detalles || []).reduce((suma, d) => {
            const precio = Number(d.precio_unitario) || 0;
            const conIva = d.productos && d.productos.aplica_iva ? 1 + IVA_RATE : 1;
            return suma + Number(d.cantidad_devuelta || 0) * precio * conIva;
        }, 0);

        let info = `<b>Fecha:</b> ${new Date(v.created_at).toLocaleString()}<br><b>Vendedor:</b> ${v.usuario}<br><b>Total:</b> $${totalVenta.toFixed(2)}`;
        if (devuelto > 0) info += ` · <b>Devuelto:</b> $${devuelto.toFixed(2)}`;
        if (anulada) info += '<br><b style="color: #991b1b;">Venta anulada: todo volvió al inventario</b>';

        document.getElementById('tk-info').innerHTML = info;

        // Estado del ticket
        const estadoDiv = document.getElementById('tk-estado');
        if (anulada) {
            estadoDiv.innerHTML = '<span class="badge-estado badge-anulada">Anulada</span>';
            document.getElementById('btnDevolver').style.display = 'none';
            document.getElementById('btnAnular').style.display = 'none';
        } else {
            estadoDiv.innerHTML = '<span class="badge-estado badge-emitida">Válida</span>';
            document.getElementById('btnAnular').style.display = 'inline-flex';
            
            // Si ya se devolvió todo, ocultamos el botón de devolver
            const hayDisponibles = (v.detalles || []).some(d => d.cantidad_disponible > 0);
            document.getElementById('btnDevolver').style.display = hayDisponibles ? 'inline-flex' : 'none';
        }

        // Tabla de detalles
        const tbody = document.getElementById('tk-detalles-body');
        if (!v.detalles || v.detalles.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="empty">Esta venta no tiene líneas de detalle registradas</td></tr>';
        } else {
            tbody.innerHTML = v.detalles.map(d => {
                // En una venta anulada todas las unidades volvieron al stock
                const devuelta = anulada ? Number(d.cantidad) : Number(d.cantidad_devuelta || 0);
                const disponible = anulada ? 0 : Number(d.cantidad_disponible || 0);
                const sinDevolucion = d.permite_devolucion === false;
                const textoDisponible = sinDevolucion ? 'No' : disponible;
                const colorDisponible = sinDevolucion ? '#6b7280' : (disponible > 0 ? '#16a34a' : '#dc2626');

                return `
                <tr>
                    <td>${d.productos ? d.productos.nombre : 'Producto Eliminado'}</td>
                    <td>$${Number(d.precio_unitario).toFixed(2)}</td>
                    <td>${d.cantidad}</td>
                    <td style="color: #b45309;">${devuelta}</td>
                    <td><b style="color: ${colorDisponible}">${textoDisponible}</b></td>
                </tr>`;
            }).join('');
        }
    }

    // --- MODAL DE DEVOLUCIÓN ---
    window.abrirModalDevolucion = function() {
        if (!comprobanteActual) return;

        if (!esAdminSolicitudes() && !autorizacionValida('DEVOLUCION')) {
            return mostrarNotificacion('Necesitas autorización del administrador para devolver', 'error');
        }

        const devolvibles = comprobanteActual.detalles.filter(d => d.permite_devolucion !== false && d.cantidad_disponible > 0);
        const bloqueados = comprobanteActual.detalles.filter(d => d.permite_devolucion === false);

        if (devolvibles.length === 0) {
            return mostrarNotificacion(
                bloqueados.length > 0 ? 'Estos productos no aceptan devoluciones' : 'Esta venta no tiene productos para devolver',
                'error'
            );
        }

        document.getElementById('modalDevolucion').classList.remove('hidden');
        document.getElementById('dev-motivo').value = '';

        const tbody = document.getElementById('dev-form-body');
        tbody.innerHTML = devolvibles.map(d => `
            <tr>
                <td>${d.productos ? d.productos.nombre : 'Prod'}</td>
                <td>${d.cantidad_disponible}</td>
                <td><input type="number" class="input-cantidad dev-qty" data-id="${d.producto_id}" data-max="${d.cantidad_disponible}" min="0" max="${d.cantidad_disponible}" value="0"></td>
            </tr>
        `).join('');

        // Si viene de una autorización, se rellenan las cantidades solicitadas
        if (autorizacionActual && Array.isArray(autorizacionActual.items)) {
            autorizacionActual.items.forEach(item => {
                const input = document.querySelector(`.dev-qty[data-id="${item.producto_id}"]`);
                if (!input) return;

                const max = Number(input.dataset.max) || 0;
                input.value = Math.min(Number(item.cantidad) || 0, max);
            });
        }
    };

    window.cerrarModalDevolucion = function() {
        document.getElementById('modalDevolucion').classList.add('hidden');
    };

    window.procesarDevolucion = async function() {
        if (!comprobanteActual) return;

        const inputs = document.querySelectorAll('.dev-qty');
        const items = [];
        let ajustado = false;

        inputs.forEach(input => {
            const max = parseInt(input.dataset.max) || 0;
            let cant = parseInt(input.value) || 0;
            if (cant > max) { cant = max; ajustado = true; }
            if (cant > 0) {
                items.push({ id: parseInt(input.dataset.id), cantidad: cant });
            }
        });

        if (items.length === 0) return mostrarNotificacion('Escribe cuántas unidades devuelves', 'error');

        const motivo = document.getElementById('dev-motivo').value.trim();
        const unidades = items.reduce((suma, item) => suma + item.cantidad, 0);

        try {
            mostrarNotificacion('Devolviendo...', 'success');
            const { error } = await supabaseClient.rpc('procesar_devolucion', {
                p_venta_id: comprobanteActual.id,
                p_usuario: nombreUsuario(),
                p_motivo: motivo,
                p_items: items
            });
            if (error) throw error;

            // Corregir el total de la venta con el importe devuelto (con IVA)
            const detallesVenta = comprobanteActual.detalles || [];
            let montoDevuelto = 0;

            items.forEach(item => {
                const detalle = detallesVenta.find(d => String(d.producto_id) === String(item.id));
                if (!detalle) return;

                const precio = Number(detalle.precio_unitario) || 0;
                const conIva = detalle.productos && detalle.productos.aplica_iva ? 1 + IVA_RATE : 1;
                montoDevuelto += item.cantidad * precio * conIva;
            });

            montoDevuelto = Number(montoDevuelto.toFixed(2));

            if (montoDevuelto > 0) {
                const ajuste = await supabaseClient.rpc('registrar_devolucion_monto', {
                    p_venta_id: comprobanteActual.id,
                    p_monto: montoDevuelto
                });
                if (ajuste.error) console.warn('No se pudo corregir el total de la venta:', ajuste.error.message);
            }

            const texto = `Devolviste ${unidades} ${unidades === 1 ? 'unidad' : 'unidades'}`;
            mostrarNotificacion(ajustado ? texto + ' (no se puede devolver más)' : texto, 'success');
            cerrarModalDevolucion();
            await buscarComprobante(); // Recargar la vista
            cargarProductosAdmin(); // Recargar stock en admin
            cargarCatalogoOffline(); // Actualizar copia offline
            cargarAvisoStock();

            // Si se devolvió todo, la venta queda anulada automáticamente
            const detallesFinales = comprobanteActual ? (comprobanteActual.detalles || []) : [];
            const todoDevuelto = detallesFinales.length > 0 &&
                detallesFinales.every(d => Number(d.cantidad_devuelta || 0) >= Number(d.cantidad));
            const yaAnulada = comprobanteActual && String(comprobanteActual.estado || '').toUpperCase() === 'ANULADA';

            if (todoDevuelto && !yaAnulada) {
                const anulada = await supabaseClient.rpc('marcar_venta_anulada', {
                    p_venta_id: comprobanteActual.id
                });

                if (anulada.error) {
                    console.warn('No se pudo anular la venta:', anulada.error.message);
                } else {
                    mostrarNotificacion('Devolviste todo: la venta quedó anulada', 'success');
                    await buscarComprobante();
                }
            }

            const quiereImprimir = await abrirConfirmacion({
                titulo: 'Devolución registrada',
                mensaje: 'El stock y el total de la venta ya están actualizados. ¿Quieres imprimir el ticket actualizado?',
                boton: 'Imprimir ticket'
            });

            if (quiereImprimir) imprimirComprobanteActual();

            await finalizarAutorizacion();
        } catch (err) {
            mostrarNotificacion('No se pudo devolver. ' + mensajeError(err), 'error');
        }
    };

    // --- ANULAR VENTA COMPLETA ---
    window.anularVentaCompleta = async function() {
        if (!comprobanteActual) return;

        if (!esAdminSolicitudes() && !autorizacionValida('ANULACION')) {
            return mostrarNotificacion('Necesitas autorización del administrador para anular', 'error');
        }

        const confirmado = await abrirConfirmacion({
            titulo: 'Anular venta',
            mensaje: 'Los productos volverán al inventario y la venta quedará sin efecto.',
            boton: 'Anular venta',
            peligro: true
        });
        if (!confirmado) return;

        try {
            mostrarNotificacion('Anulando...', 'success');
            const { error } = await supabaseClient.rpc('anular_venta_completa', {
                p_venta_id: comprobanteActual.id,
                p_usuario: nombreUsuario(),
                p_motivo: 'Anulación manual desde administración'
            });
            if (error) throw error;

            mostrarNotificacion('Venta anulada. Los productos volvieron al inventario.', 'success');
            await buscarComprobante();
            cargarProductosAdmin();
            cargarCatalogoOffline();

            const quiereImprimir = await abrirConfirmacion({
                titulo: 'Venta anulada',
                mensaje: '¿Quieres imprimir el ticket anulado?',
                boton: 'Imprimir ticket'
            });

            if (quiereImprimir) imprimirComprobanteActual();

            await finalizarAutorizacion();
        } catch (err) {
            mostrarNotificacion('No se pudo anular. ' + mensajeError(err), 'error');
        }
    };
});