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

const ROLES = {
    SUPER_ADMIN: { nombre: 'Super admin', clase: 'bo-rol-super' },
    ADMIN: { nombre: 'Administrador', clase: 'bo-rol-admin' },
    GERENTE: { nombre: 'Gerente', clase: 'bo-rol-gerente' },
    CAJERO: { nombre: 'Cajero', clase: 'bo-rol-cajero' },
    INVITADO: { nombre: 'Invitado', clase: 'bo-rol-invitado' }
};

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

        if (perfil.bloqueado === true) {
            mostrarDenegado();
            return;
        }

        perfilActual = perfil;
        $('boUsuario').textContent = perfil.nombre || perfil.email || 'Super administrador';
        mostrarApp();

        try { await supabaseClient.rpc('registrar_mi_acceso'); } catch (err) { /* opcional */ }

        await cargarUsuarios();
        cargarDashboard();
        iniciarTiempoRealPanel();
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

let chartHoras = null;
let chartSemana = null;

function inicioDelDia() {
    const fecha = new Date();
    fecha.setHours(0, 0, 0, 0);
    return fecha.toISOString();
}

function inicioDelMes() {
    const fecha = new Date();
    fecha.setDate(1);
    fecha.setHours(0, 0, 0, 0);
    return fecha.toISOString();
}

function inicioHace7Dias() {
    const fecha = new Date();
    fecha.setDate(fecha.getDate() - 6);
    fecha.setHours(0, 0, 0, 0);
    return fecha.toISOString();
}

function renderGraficos(ventasHoy, ventasSemana) {
    if (typeof Chart === 'undefined') return;

    const porHora = new Array(24).fill(0);
    ventasHoy
        .filter(v => String(v.estado || '').toUpperCase() !== 'ANULADA')
        .forEach(v => {
            const hora = new Date(v.created_at).getHours();
            porHora[hora] += Number(v.total || 0);
        });

    const etiquetasHoras = Array.from({ length: 24 }, (_, i) => `${i}:00`);

    if (!chartHoras) {
        chartHoras = new Chart(document.getElementById('chartHoras'), {
            type: 'bar',
            data: {
                labels: etiquetasHoras,
                datasets: [{
                    label: 'Ventas',
                    data: porHora,
                    backgroundColor: '#6366f1',
                    borderRadius: 5,
                    maxBarThickness: 26
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    y: { beginAtZero: true, ticks: { callback: (valor) => '$' + valor } },
                    x: { ticks: { maxTicksLimit: 12 } }
                }
            }
        });
    } else {
        chartHoras.data.datasets[0].data = porHora;
        chartHoras.update('none');
    }

    const dias = [];
    for (let i = 6; i >= 0; i--) {
        const dia = new Date();
        dia.setDate(dia.getDate() - i);
        dia.setHours(0, 0, 0, 0);
        dias.push(dia);
    }

    const totales = dias.map(dia => {
        const fin = new Date(dia);
        fin.setDate(fin.getDate() + 1);

        return ventasSemana
            .filter(v => {
                const fecha = new Date(v.created_at);
                return fecha >= dia && fecha < fin && String(v.estado || '').toUpperCase() !== 'ANULADA';
            })
            .reduce((suma, v) => suma + Number(v.total || 0), 0);
    });

    const etiquetasDias = dias.map(d => d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' }));

    if (!chartSemana) {
        chartSemana = new Chart(document.getElementById('chartSemana'), {
            type: 'line',
            data: {
                labels: etiquetasDias,
                datasets: [{
                    label: 'Ventas',
                    data: totales,
                    borderColor: '#10b981',
                    backgroundColor: 'rgba(16, 185, 129, 0.15)',
                    fill: true,
                    tension: 0.3,
                    pointBackgroundColor: '#10b981',
                    pointRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true, ticks: { callback: (valor) => '$' + valor } } }
            }
        });
    } else {
        chartSemana.data.datasets[0].data = totales;
        chartSemana.update('none');
    }
}

async function cargarDashboard() {
    const set = (id, valor) => { const el = $(id); if (el) el.textContent = valor; };

    try {
        const [ventasHoy, comprasMes, ultimasVentas, ultimasCompras, productos, perfiles, ventasSemana] = await Promise.all([
            supabaseClient.from('ventas').select('id,total,estado,total_devuelto,usuario,created_at').gte('created_at', inicioDelDia()),
            supabaseClient.from('compras').select('total,created_at').gte('created_at', inicioDelMes()),
            supabaseClient.from('ventas').select('id,total,estado,usuario,created_at').order('created_at', { ascending: false }).limit(8),
            supabaseClient.from('compras').select('id,total,created_at,proveedores(nombre)').order('created_at', { ascending: false }).limit(5),
            supabaseClient.from('productos').select('id,nombre,stock,stock_minimo,fecha_vencimiento,a_retirar').eq('activo', true),
            supabaseClient.from('perfiles').select('id,activo,bloqueado'),
            supabaseClient.from('ventas').select('created_at,total,estado').gte('created_at', inicioHace7Dias())
        ]);

        const ventas = ventasHoy.data || [];
        const validas = ventas.filter(v => String(v.estado || '').toUpperCase() !== 'ANULADA');
        const dinero = validas.reduce((s, v) => s + Number(v.total || 0), 0);
        const devuelto = ventas.reduce((s, v) => s + Number(v.total_devuelto || 0), 0);

        set('dashVentas', String(validas.length));
        set('dashDinero', '$' + dinero.toFixed(2));
        set('dashDevuelto', '$' + devuelto.toFixed(2));

        const stocks = (productos.data || []).filter(p => Number(p.stock || 0) <= Number(p.stock_minimo || 0));
        set('dashStockBajo', String(stocks.length));

        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);
        const limite = new Date(hoy);
        limite.setDate(limite.getDate() + 30);

        const porVencer = (productos.data || []).filter(p => {
            if (!p.fecha_vencimiento) return false;
            if (Number(p.stock || 0) <= 0) return false;
            return new Date(p.fecha_vencimiento + 'T00:00:00') <= limite;
        });
        set('dashPorVencer', String(porVencer.length));

        set('dashCompras', '$' + (comprasMes.data || []).reduce((s, c) => s + Number(c.total || 0), 0).toFixed(2));
        set('dashEmpleados', String((perfiles.data || []).filter(p => p.activo !== false && p.bloqueado !== true).length));

        const mapa = {};
        ventas.forEach(v => {
            const nombre = v.usuario || 'Sin nombre';
            if (!mapa[nombre]) mapa[nombre] = { ventas: 0, total: 0, devuelto: 0, anuladas: 0 };

            if (String(v.estado || '').toUpperCase() === 'ANULADA') {
                mapa[nombre].anuladas++;
            } else {
                mapa[nombre].ventas++;
                mapa[nombre].total += Number(v.total || 0);
            }

            mapa[nombre].devuelto += Number(v.total_devuelto || 0);
        });

        const filas = Object.entries(mapa).sort((a, b) => b[1].total - a[1].total);
        $('boVentasEmpleado').innerHTML = filas.length
            ? filas.map(([nombre, datos]) => `<tr>
                    <td><b>${escapar(nombre)}</b></td>
                    <td>${datos.ventas}</td>
                    <td>$${datos.total.toFixed(2)}</td>
                    <td>$${datos.devuelto.toFixed(2)}</td>
                    <td>${datos.anuladas}</td>
                </tr>`).join('')
            : '<tr><td colspan="5" class="empty">Sin ventas hoy</td></tr>';

        $('boStockBajo').innerHTML = stocks.length
            ? stocks.sort((a, b) => Number(a.stock) - Number(b.stock)).slice(0, 10).map(p => `<div class="bo-lista-item">
                    <span>${escapar(p.nombre)}</span><b>${p.stock} / mín ${p.stock_minimo || 0}</b>
                </div>`).join('')
            : '<p class="empty">Todo el stock está bien</p>';

        $('boPorVencer').innerHTML = porVencer.length
            ? porVencer
                .sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento)))
                .slice(0, 12)
                .map(p => {
                    const fecha = new Date(p.fecha_vencimiento + 'T00:00:00');
                    const dias = Math.ceil((fecha - hoy) / 86400000);
                    const fechaTexto = fecha.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
                    const texto = dias < 0
                        ? `vencido hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`
                        : (dias === 0 ? 'vence hoy' : (dias === 1 ? 'vence mañana' : `en ${dias} días`));
                    const color = dias < 0 ? 'color:#dc2626;' : '';
                    const etiqueta = (p.a_retirar || dias < 0) ? ' <span class="badge-retirar">A RETIRAR</span>' : '';

                    return `<div class="bo-lista-item clickable" onclick="abrirVencimiento(${p.id})">
                        <span>${escapar(p.nombre)}${etiqueta}</span><b style="${color}">${fechaTexto} · ${texto}</b>
                    </div>`;
                }).join('')
            : '<p class="empty">Sin vencimientos próximos</p>';

        $('boUltimasVentas').innerHTML = (ultimasVentas.data || []).length
            ? ultimasVentas.data.map(v => `<tr class="bo-fila-click" onclick="abrirVenta(${v.id})">
                    <td>#${String(v.id).padStart(6, '0')}</td>
                    <td>${escapar(v.usuario || '-')}</td>
                    <td>$${Number(v.total || 0).toFixed(2)}</td>
                    <td>${String(v.estado || '').toUpperCase() === 'ANULADA' ? 'Anulada' : 'Válida'}</td>
                </tr>`).join('')
            : '<tr><td colspan="4" class="empty">Sin ventas</td></tr>';

        $('boUltimasCompras').innerHTML = (ultimasCompras.data || []).length
            ? ultimasCompras.data.map(c => `<tr class="bo-fila-click" onclick="abrirCompra(${c.id})">
                    <td>${new Date(c.created_at).toLocaleDateString()}</td>
                    <td>${c.proveedores ? escapar(c.proveedores.nombre) : '-'}</td>
                    <td>$${Number(c.total || 0).toFixed(2)}</td>
                </tr>`).join('')
            : '<tr><td colspan="3" class="empty">Sin compras</td></tr>';

        renderGraficos(ventas, ventasSemana.data || []);
    } catch (err) {
        /* si alguna tabla falla, se dejan los valores por defecto */
    }
}

let temporizadorPanel = null;

function recargarPanelTiempoReal() {
    clearTimeout(temporizadorPanel);
    temporizadorPanel = setTimeout(cargarDashboard, 500);
}

function iniciarTiempoRealPanel() {
    supabaseClient
        .channel('admin-panel')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ventas' }, recargarPanelTiempoReal)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'compras' }, recargarPanelTiempoReal)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'productos' }, recargarPanelTiempoReal)
        .subscribe();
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
        cargarAuditoria();
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty">No se pudieron cargar los usuarios. ¿Ejecutaste el sql/019?</td></tr>';
    }
}

function resumenModulos(usuario) {
    if (usuario.rol === 'SUPER_ADMIN') return 'Todos';
    if (usuario.rol === 'INVITADO') return 'Solo lectura';

    const permisos = usuario.permisos || {};
    const activos = MODULOS.filter(([clave]) => permisos[clave] === true).length;

    if (activos === 0) return 'Ninguno';
    return `${activos} de ${MODULOS.length}`;
}

function renderUsuarios() {
    const tbody = $('boUsuarios');

    if (!usuarios.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty">No hay usuarios</td></tr>';
        return;
    }

    tbody.innerHTML = usuarios.map((usuario) => {
        const infoRol = ROLES[usuario.rol] || ROLES.CAJERO;
        const ultimo = usuario.ultimo_acceso
            ? new Date(usuario.ultimo_acceso).toLocaleString()
            : 'Nunca';

        const estado = usuario.bloqueado
            ? '<span style="color:#b91c1c;font-weight:600;">Bloqueado</span>'
            : '<span style="color:#059669;font-weight:600;">Activo</span>';

        return `<tr>
            <td><b>${escapar(usuario.nombre || '-')}</b></td>
            <td>${escapar(usuario.email || '-')}</td>
            <td><span class="bo-badge-rol ${infoRol.clase}">${infoRol.nombre}</span></td>
            <td>${resumenModulos(usuario)}</td>
            <td>${ultimo}</td>
            <td>${estado}</td>
            <td class="td-acciones">
                <button class="btn-icon btn-editar" title="Editar" onclick="abrirEditar('${usuario.id}')">✏️</button>
                <button class="btn-icon btn-stock" title="Permisos" onclick="abrirPermisos('${usuario.id}')">🔐</button>
                <button class="btn-icon btn-print" title="Contraseña" onclick="abrirPassword('${usuario.id}')">🔑</button>
                <button class="btn-icon btn-ver" title="Duplicar" onclick="abrirDuplicar('${usuario.id}')">⧉</button>
                <button class="btn-icon btn-editar" title="Ventas" onclick="abrirVentas('${usuario.id}')">📊</button>
                <button class="btn-icon btn-eliminar" title="${usuario.bloqueado ? 'Desbloquear' : 'Bloquear'}" onclick="cambiarBloqueo('${usuario.id}')">${usuario.bloqueado ? '🔓' : '🔒'}</button>
            </td>
        </tr>`;
    }).join('');
}

async function cargarAuditoria() {
    const tbody = $('boAuditoria');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" class="empty">Cargando...</td></tr>';

    try {
        const { data, error } = await supabaseClient
            .from('auditoria_usuarios')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50);

        if (error) throw error;

        const entradas = data || [];

        if (!entradas.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="empty">Todavía no hay cambios</td></tr>';
            return;
        }

        const nombreDe = (id) => {
            const usuario = usuarios.find(u => u.id === id);
            return usuario ? (usuario.nombre || usuario.email) : '-';
        };

        tbody.innerHTML = entradas.map(entrada => `<tr>
            <td>${new Date(entrada.created_at).toLocaleString()}</td>
            <td>${escapar(entrada.actor_nombre || 'Sistema')}</td>
            <td><b>${escapar(entrada.accion || '')}</b></td>
            <td>${escapar(nombreDe(entrada.usuario_id))}</td>
            <td>${escapar(entrada.detalle || '')}</td>
        </tr>`).join('');
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty">No se pudo cargar el historial</td></tr>';
    }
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

window.abrirVenta = async function (id) {
    $('boVentaTitulo').textContent = 'Venta #' + String(id).padStart(6, '0');
    $('boVentaInfo').textContent = 'Cargando...';
    $('boVentaBody').innerHTML = '';
    $('boVentaTotales').innerHTML = '';
    $('boModalVenta').classList.remove('hidden');

    try {
        const { data: venta, error } = await supabaseClient
            .from('ventas')
            .select(`
                *,
                venta_detalles ( *, productos (nombre) ),
                devoluciones ( devolucion_detalles ( producto_id, cantidad ) )
            `)
            .eq('id', id)
            .single();

        if (error || !venta) throw new Error('Venta no encontrada');

        const devueltas = {};
        (venta.devoluciones || []).forEach(dev => {
            (dev.devolucion_detalles || []).forEach(x => {
                devueltas[x.producto_id] = (devueltas[x.producto_id] || 0) + Number(x.cantidad || 0);
            });
        });

        const anulada = String(venta.estado || '').toUpperCase() === 'ANULADA';

        const filas = (venta.venta_detalles || []).map(d => {
            const precio = Number(d.precio_unitario || 0);
            const vendidas = Number(d.cantidad || 0);
            const devuelta = devueltas[d.producto_id] || 0;
            const neta = Math.max(0, vendidas - devuelta);

            return {
                nombre: d.productos ? d.productos.nombre : 'Producto',
                precio,
                vendidas,
                devuelta,
                neta,
                total: precio * neta
            };
        });

        $('boVentaBody').innerHTML = filas.length
            ? filas.map(f => `<tr>
                    <td>${escapar(f.nombre)}</td>
                    <td>$${f.precio.toFixed(2)}</td>
                    <td>${f.vendidas}</td>
                    <td>${f.devuelta}</td>
                    <td>${f.neta}</td>
                    <td>$${f.total.toFixed(2)}</td>
                </tr>`).join('')
            : '<tr><td colspan="6" class="empty">Sin líneas</td></tr>';

        const base = filas.reduce((s, f) => s + f.total, 0);
        const total = anulada ? 0 : Number(venta.total || 0);
        const descuento = Number(venta.descuento || 0);
        const iva = anulada ? 0 : Math.max(0, total - base + descuento);
        const devuelto = Number(venta.total_devuelto || 0);

        $('boVentaInfo').innerHTML = `
            <b>Fecha:</b> ${new Date(venta.created_at).toLocaleString()}<br>
            <b>Empleado:</b> ${escapar(venta.usuario || '-')}<br>
            <b>Comprobante:</b> ${escapar(venta.tipo_comprobante || 'TICKET')} · <b>Pago:</b> ${escapar(venta.metodo_pago || '-')}<br>
            <b>Estado:</b> ${anulada ? 'Anulada' : 'Válida'}
        `;

        $('boVentaTotales').innerHTML = `
            <div><span>Subtotal</span><span>$${base.toFixed(2)}</span></div>
            <div><span>IVA</span><span>$${iva.toFixed(2)}</span></div>
            ${descuento > 0 ? `<div><span>Descuento</span><span>-$${descuento.toFixed(2)}</span></div>` : ''}
            ${devuelto > 0 ? `<div><span>Devuelto (ya descontado)</span><span>$${devuelto.toFixed(2)}</span></div>` : ''}
            <div class="bo-total"><span>TOTAL</span><span>$${total.toFixed(2)}</span></div>
        `;
    } catch (err) {
        $('boVentaInfo').textContent = 'No se pudo cargar la venta';
    }
};

window.abrirCompra = async function (id) {
    $('boCompraTitulo').textContent = 'Compra #' + String(id).padStart(6, '0');
    $('boCompraInfo').textContent = 'Cargando...';
    $('boCompraBody').innerHTML = '';
    $('boCompraTotales').innerHTML = '';
    $('boModalCompra').classList.remove('hidden');

    try {
        const { data: compra, error } = await supabaseClient
            .from('compras')
            .select(`
                *,
                proveedores (nombre),
                compra_detalles ( *, productos (nombre) )
            `)
            .eq('id', id)
            .single();

        if (error || !compra) throw new Error('Compra no encontrada');

        const filas = (compra.compra_detalles || []).map(d => {
            const cantidad = Number(d.cantidad || 0);
            const costo = Number(d.costo_unitario || 0);
            return {
                nombre: d.productos ? d.productos.nombre : 'Producto',
                cantidad,
                costo,
                subtotal: cantidad * costo
            };
        });

        $('boCompraBody').innerHTML = filas.length
            ? filas.map(f => `<tr>
                    <td>${escapar(f.nombre)}</td>
                    <td>${f.cantidad}</td>
                    <td>$${f.costo.toFixed(2)}</td>
                    <td>$${f.subtotal.toFixed(2)}</td>
                </tr>`).join('')
            : '<tr><td colspan="4" class="empty">Sin líneas</td></tr>';

        const total = filas.reduce((s, f) => s + f.subtotal, 0);

        $('boCompraInfo').innerHTML = `
            <b>Fecha:</b> ${new Date(compra.created_at).toLocaleString()}<br>
            <b>Proveedor:</b> ${escapar(compra.proveedores ? compra.proveedores.nombre : '-')}<br>
            <b>Factura:</b> ${escapar(compra.numero_factura || '-')}<br>
            <b>Notas:</b> ${escapar(compra.notas || '-')}
        `;

        $('boCompraTotales').innerHTML = `
            <div><span>Artículos</span><span>${filas.reduce((s, f) => s + f.cantidad, 0)}</span></div>
            <div class="bo-total"><span>TOTAL</span><span>$${total.toFixed(2)}</span></div>
        `;
    } catch (err) {
        $('boCompraInfo').textContent = 'No se pudo cargar la compra';
    }
};

let vencimientoId = null;
let vencimientoStock = 0;
let vencimientoNombre = '';
let vencimientoRetirar = false;

window.abrirVencimiento = async function (id) {
    try {
        const { data: producto, error } = await supabaseClient
            .from('productos')
            .select('id,nombre,codigo,stock,fecha_vencimiento,a_retirar, unidades_medida(abreviatura,nombre)')
            .eq('id', id)
            .single();

        if (error || !producto) return alerta('Producto no encontrado');

        vencimientoId = id;
        vencimientoStock = Number(producto.stock || 0);
        vencimientoNombre = producto.nombre;
        vencimientoRetirar = producto.a_retirar === true;

        const fecha = new Date(producto.fecha_vencimiento + 'T00:00:00');
        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);
        const dias = Math.ceil((fecha - hoy) / 86400000);
        const fechaTexto = fecha.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const texto = dias < 0
            ? `vencido hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`
            : (dias === 0 ? 'vence hoy' : (dias === 1 ? 'vence mañana' : `en ${dias} días`));

        const presentacion = producto.unidades_medida
            ? `${producto.unidades_medida.abreviatura} - ${producto.unidades_medida.nombre}`
            : 'Unidad';

        const etiquetaRetirar = (vencimientoRetirar || dias < 0)
            ? ' <span class="badge-retirar">A RETIRAR</span>'
            : '';

        $('boVencimientoInfo').innerHTML = `
            <b>${escapar(producto.nombre)}</b>${etiquetaRetirar}<br>
            Código: ${escapar(producto.codigo || '-')}<br>
            Vence: ${fechaTexto} (${texto})<br>
            Presentación: ${escapar(presentacion)}<br>
            Stock actual: <b>${vencimientoStock}</b>
        `;

        $('boVencCantidad').max = vencimientoStock;
        $('boVencCantidad').value = vencimientoStock;
        $('boVencLote').value = '';

        $('boModalVencimiento').classList.remove('hidden');
    } catch (err) {
        alerta('No se pudo abrir el producto');
    }
};

window.retirarVencido = async function (todoYOcultar) {
    if (!vencimientoId) return;

    const lote = $('boVencLote').value.trim();
    const cantidad = todoYOcultar
        ? vencimientoStock
        : parseInt($('boVencCantidad').value) || 0;

    if (cantidad <= 0) return alerta('Escribe una cantidad válida');
    if (cantidad > vencimientoStock) return alerta('No puedes retirar más que el stock actual');

    const mensaje = todoYOcultar
        ? `¿Retirar las ${vencimientoStock} unidades y ocultar el producto?`
        : `¿Retirar ${cantidad} unidades?`;

    if (!(await confirmarBo(mensaje, todoYOcultar ? 'Retirar y ocultar' : 'Retirar'))) return;

    try {
        const { error } = await supabaseClient.rpc('retirar_vencido_parcial', {
            p_producto_id: vencimientoId,
            p_cantidad: cantidad,
            p_lote: lote || null,
            p_ocultar: !!todoYOcultar
        });

        if (error) throw error;

        cerrarModal('boModalVencimiento');
        vencimientoId = null;
        alerta('Retiro registrado', 'ok');
        cargarDashboard();
    } catch (err) {
        alerta('No se pudo retirar: ' + (err.message || 'error'));
    }
};

window.reponerVencido = async function () {
    if (!vencimientoId) return;

    if (vencimientoRetirar && vencimientoStock > 0) {
        return alerta('Primero retira el stock vencido. Después podrás reponer.');
    }

    const lote = $('boVencLote').value.trim();
    const cantidad = parseInt($('boVencCantidad').value) || 0;

    if (cantidad <= 0) return alerta('Escribe una cantidad válida');

    if (!(await confirmarBo(`¿Reponer ${cantidad} unidades?`, 'Reponer'))) return;

    try {
        const { error } = await supabaseClient.rpc('reponer_producto', {
            p_producto_id: vencimientoId,
            p_cantidad: cantidad,
            p_lote: lote || null
        });

        if (error) throw error;

        cerrarModal('boModalVencimiento');
        vencimientoId = null;
        alerta('Stock repuesto', 'ok');
        cargarDashboard();
    } catch (err) {
        alerta('No se pudo reponer: ' + (err.message || 'error'));
    }
};

let resolverBoConfirm = null;

function confirmarBo(mensaje, boton = 'Aceptar', titulo = '¿Seguro?') {
    return new Promise((resolver) => {
        resolverBoConfirm = resolver;
        $('boConfirmTitulo').textContent = titulo;
        $('boConfirmMensaje').textContent = mensaje;
        $('boConfirmAceptar').textContent = boton;
        $('boModalConfirmar').classList.remove('hidden');
    });
}

window.cerrarBoConfirmar = function (valor) {
    $('boModalConfirmar').classList.add('hidden');

    const resolver = resolverBoConfirm;
    resolverBoConfirm = null;
    if (resolver) resolver(!!valor);
};

window.abrirCrearUsuario = function () {
    $('boCrearNombre').value = '';
    $('boCrearEmail').value = '';
    $('boCrearPassword').value = '';
    $('boCrearRol').value = 'CAJERO';
    $('boModalCrear').classList.remove('hidden');
};

window.crearUsuario = async function () {
    const nombre = $('boCrearNombre').value.trim();
    const email = $('boCrearEmail').value.trim();
    const password = $('boCrearPassword').value;
    const rol = $('boCrearRol').value;

    if (!email) return alerta('Escribe el correo');
    if (password.length < 6) return alerta('La contraseña debe tener al menos 6 caracteres');

    try {
        const { error } = await supabaseClient.rpc('admin_crear_usuario', {
            p_email: email,
            p_password: password,
            p_nombre: nombre || email.split('@')[0],
            p_rol: rol
        });

        if (error) throw error;

        cerrarModal('boModalCrear');
        alerta('Usuario creado. Ya puede iniciar sesión.', 'ok');
        await cargarUsuarios();
    } catch (err) {
        alerta('No se pudo crear: ' + (err.message || 'error'));
    }
};

window.abrirEditar = function (id) {
    const usuario = usuarios.find(u => u.id === id);
    if (!usuario) return;

    editandoId = id;
    $('boNombre').value = usuario.nombre || '';
    $('boRol').value = usuario.rol || 'CAJERO';
    $('boBloqueado').checked = usuario.bloqueado === true;
    $('boModalUsuario').classList.remove('hidden');
};

window.guardarUsuario = async function () {
    if (!editandoId) return;

    const usuario = usuarios.find(u => u.id === editandoId);
    if (!usuario) return;

    const nombre = $('boNombre').value.trim();
    const rol = $('boRol').value;
    const bloqueado = $('boBloqueado').checked;

    if (!nombre) return alerta('Escribe el nombre');

    const soyYo = perfilActual && perfilActual.id === editandoId;
    if (soyYo && bloqueado) return alerta('No puedes bloquearte a ti mismo');
    if (soyYo && rol !== 'SUPER_ADMIN') return alerta('No puedes quitarte el rol de super administrador');

    try {
        const { error } = await supabaseClient
            .from('perfiles')
            .update({ nombre, rol })
            .eq('id', editandoId);

        if (error) throw error;

        if (usuario.bloqueado !== bloqueado) {
            const bloqueo = await supabaseClient.rpc('admin_bloquear_usuario', {
                p_user_id: editandoId,
                p_bloqueado: bloqueado
            });
            if (bloqueo.error) throw bloqueo.error;
        }

        if (soyYo) perfilActual.nombre = nombre;

        cerrarModal('boModalUsuario');
        editandoId = null;
        await cargarUsuarios();
    } catch (err) {
        alerta('No se pudo guardar: ' + (err.message || 'error'));
    }
};

window.cambiarBloqueo = async function (id) {
    const usuario = usuarios.find(u => u.id === id);
    if (!usuario) return;

    if (perfilActual && perfilActual.id === id) return alerta('No puedes bloquearte a ti mismo');

    const accion = usuario.bloqueado ? 'desbloquear' : 'bloquear';
    if (!(await confirmarBo(`¿Seguro que quieres ${accion} a ${usuario.nombre || usuario.email}?`, accion === 'bloquear' ? 'Bloquear' : 'Desbloquear'))) return;

    try {
        const { error } = await supabaseClient.rpc('admin_bloquear_usuario', {
            p_user_id: id,
            p_bloqueado: !usuario.bloqueado
        });

        if (error) throw error;

        await cargarUsuarios();
    } catch (err) {
        alerta('No se pudo cambiar el bloqueo: ' + (err.message || 'error'));
    }
};

let duplicarOrigenId = null;

window.abrirDuplicar = function (id) {
    const origen = usuarios.find(u => u.id === id);
    if (!origen) return;

    duplicarOrigenId = id;
    $('boDuplicarInfo').textContent = `Se copiarán el rol (${(ROLES[origen.rol] || {}).nombre || origen.rol}) y los permisos de ${origen.nombre || origen.email}.`;
    $('boDuplicarNombre').value = `${origen.nombre || ''} (copia)`;
    $('boDuplicarEmail').value = '';
    $('boDuplicarPassword').value = '';
    $('boModalDuplicar').classList.remove('hidden');
};

window.duplicarUsuario = async function () {
    if (!duplicarOrigenId) return;

    const nombre = $('boDuplicarNombre').value.trim();
    const email = $('boDuplicarEmail').value.trim();
    const password = $('boDuplicarPassword').value;

    if (!email) return alerta('Escribe el correo');
    if (password.length < 6) return alerta('La contraseña debe tener al menos 6 caracteres');

    try {
        const { error } = await supabaseClient.rpc('admin_duplicar_usuario', {
            p_origen_id: duplicarOrigenId,
            p_email: email,
            p_password: password,
            p_nombre: nombre || email.split('@')[0]
        });

        if (error) throw error;

        cerrarModal('boModalDuplicar');
        duplicarOrigenId = null;
        alerta('Usuario duplicado. Ya puede iniciar sesión.', 'ok');
        await cargarUsuarios();
    } catch (err) {
        alerta('No se pudo duplicar: ' + (err.message || 'error'));
    }
};

window.abrirVentas = async function (id) {
    const usuario = usuarios.find(u => u.id === id);
    if (!usuario) return;

    $('boVentasTitulo').textContent = 'Ventas de ' + (usuario.nombre || usuario.email);
    $('boVentasResumen').innerHTML = '<div class="bo-dato"><span>Ventas</span><b>...</b></div>';
    $('boVentasBody').innerHTML = '<tr><td colspan="4" class="empty">Cargando...</td></tr>';
    $('boModalVentas').classList.remove('hidden');

    try {
        const { data, error } = await supabaseClient
            .from('ventas')
            .select('id, total, estado, total_devuelto, created_at')
            .eq('usuario', usuario.nombre)
            .order('created_at', { ascending: false })
            .limit(50);

        if (error) throw error;

        const ventas = data || [];
        const validas = ventas.filter(v => String(v.estado || '').toUpperCase() !== 'ANULADA');
        const total = validas.reduce((s, v) => s + Number(v.total || 0), 0);
        const devuelto = ventas.reduce((s, v) => s + Number(v.total_devuelto || 0), 0);
        const anuladas = ventas.length - validas.length;

        $('boVentasResumen').innerHTML = `
            <div class="bo-dato"><span>Ventas</span><b>${validas.length}</b></div>
            <div class="bo-dato"><span>Total vendido</span><b>$${total.toFixed(2)}</b></div>
            <div class="bo-dato"><span>Devuelto</span><b>$${devuelto.toFixed(2)}</b></div>
            <div class="bo-dato"><span>Anuladas</span><b>${anuladas}</b></div>
        `;

        $('boVentasBody').innerHTML = ventas.length
            ? ventas.map(v => `<tr>
                    <td>${new Date(v.created_at).toLocaleString()}</td>
                    <td>#${String(v.id).padStart(6, '0')}</td>
                    <td class="td-num">$${Number(v.total || 0).toFixed(2)}</td>
                    <td>${String(v.estado || '').toUpperCase() === 'ANULADA' ? 'Anulada' : 'Válida'}</td>
                </tr>`).join('')
            : '<tr><td colspan="4" class="empty">Este usuario no tiene ventas</td></tr>';
    } catch (err) {
        $('boVentasBody').innerHTML = '<tr><td colspan="4" class="empty">No se pudieron cargar las ventas</td></tr>';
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
