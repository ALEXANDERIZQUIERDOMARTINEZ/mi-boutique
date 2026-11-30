/**
 * bajo-pedido.js — Fábrica: pedidos BAJO PEDIDO (fabricación por encargo)
 *
 * El cliente pide prendas en los colores/tallas que necesita, del catálogo
 * o fuera de él. Para empezar a fabricar paga un % de anticipo; al
 * terminar paga el saldo. Nosotros fijamos la fecha de entrega.
 *
 * Estados:  esperando_anticipo → en_fabricacion → listo → entregado
 *           (o cancelado en cualquier momento)
 *  - Pasa solo a "en fabricación" cuando lo pagado alcanza el anticipo.
 *  - Solo se marca "entregado" con el saldo en $0.
 *
 * Cada pago se guarda en el pedido Y como ingreso en "Gastos e Ingresos"
 * (movimientosFabrica), en una sola escritura (o todo o nada).
 *
 * Dashboard: tarjeta "Bajo pedido" con los pedidos activos ordenados por
 * fecha de entrega (atrasados, hoy, esta semana) y el saldo por cobrar.
 *
 * Colección: pedidosBajoPedido (ver firestore.rules). Permiso: fabrica_gestionar.
 */
import {
    collection, doc, query, where, onSnapshot, writeBatch, Timestamp, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { registrarAuditoria } from '../../auditoria.js?v=1.1.0';

const db = window.db;
const COLECCION = 'pedidosBajoPedido';
const TENANT = () => window.expectedTenantId || 'fabrica';
const ANTICIPO_DEFECTO = 50; // %

const ESTADOS = {
    esperando_anticipo: { label: 'Esperando anticipo', clase: 'is-wait', icono: 'bi-hourglass-split' },
    en_fabricacion:     { label: 'En fabricación',     clase: 'is-making', icono: 'bi-scissors' },
    listo:              { label: 'Listo para entregar', clase: 'is-ready', icono: 'bi-box-seam' },
    entregado:          { label: 'Entregado',          clase: 'is-done', icono: 'bi-check2-circle' },
    cancelado:          { label: 'Cancelado',          clase: 'is-cancel', icono: 'bi-x-circle' },
};
const ACTIVOS = ['esperando_anticipo', 'en_fabricacion', 'listo'];
const METODOS = ['Efectivo', 'Transferencia', 'Nequi', 'Daviplata', 'Tarjeta', 'Otro'];

const moneda = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fechaCorta = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
const toast = (m, t = 'success') => (window.showToast ? window.showToast(m, t) : alert(m));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Pesos sin decimales: "70.000" (punto de miles) → 70000
const num = (v) => { if (typeof v === 'number') return v; const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return isNaN(n) ? 0 : n; };
const folio = (id) => (id || '').slice(0, 6).toUpperCase();

let pedidos = [];
let filtro = 'activos';
let busqueda = '';
let iniciado = false;

function puedeUsar() {
    const ctx = window.appContext;
    return !!ctx && (ctx.isSuperAdmin || ctx.permisos?.fabrica_gestionar === true);
}

// ── Cálculos ─────────────────────────────────────────────────────────────
const totalDe = (items) => (items || []).reduce((s, it) => s + num(it.cantidad) * num(it.precio), 0);
const pagadoDe = (p) => (p.pagos || []).reduce((s, pg) => s + num(pg.monto), 0);
const saldoDe = (p) => Math.max(0, num(p.total) - pagadoDe(p));
const anticipoDe = (p) => Math.round(num(p.total) * num(p.porcentajeAnticipo) / 100);
const fechaDe = (p) => p.fechaEntrega?.toDate ? p.fechaEntrega.toDate() : null;

function diasHasta(fecha) {
    if (!fecha) return null;
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const f = new Date(fecha); f.setHours(0, 0, 0, 0);
    return Math.round((f - hoy) / 86400000);
}
function chipEntrega(p) {
    if (!ACTIVOS.includes(p.estado)) return '';
    const d = diasHasta(fechaDe(p));
    if (d === null) return '<span class="bp-due is-none"><i class="bi bi-calendar-x"></i>Sin fecha de entrega</span>';
    if (d < 0) return `<span class="bp-due is-late"><i class="bi bi-exclamation-triangle-fill"></i>Atrasado ${-d} día${d === -1 ? '' : 's'}</span>`;
    if (d === 0) return '<span class="bp-due is-today"><i class="bi bi-alarm"></i>Se entrega hoy</span>';
    if (d === 1) return '<span class="bp-due is-soon"><i class="bi bi-calendar-event"></i>Mañana</span>';
    if (d <= 7) return `<span class="bp-due is-soon"><i class="bi bi-calendar-event"></i>En ${d} días</span>`;
    return `<span class="bp-due"><i class="bi bi-calendar"></i>En ${d} días</span>`;
}
const chipEstado = (e) => { const x = ESTADOS[e] || ESTADOS.esperando_anticipo; return `<span class="bp-state ${x.clase}"><i class="bi ${x.icono}"></i>${x.label}</span>`; };
const prendasDe = (p) => (p.items || []).reduce((s, it) => s + num(it.cantidad), 0);

// Orden: atrasados primero, luego por fecha más cercana; sin fecha al final.
function ordenarActivos(lista) {
    return [...lista].sort((a, b) => {
        const fa = fechaDe(a)?.getTime() ?? Infinity, fb = fechaDe(b)?.getTime() ?? Infinity;
        return fa - fb;
    });
}

// ── Escrituras ───────────────────────────────────────────────────────────
function datosAuditoria() {
    const c = window.appContext || {};
    return { uid: c.userId || null, nombre: c.nombre || c.email || 'Usuario' };
}

async function guardarPedido(id, datos) {
    const batch = writeBatch(db);
    const ref = id ? doc(db, COLECCION, id) : doc(collection(db, COLECCION));
    if (id) {
        batch.update(ref, { ...datos, updatedAt: serverTimestamp() });
    } else {
        batch.set(ref, {
            ...datos,
            tenantId: TENANT(),
            estado: 'esperando_anticipo',
            pagos: [],
            creadoPor: datosAuditoria(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    }
    await batch.commit();
    registrarAuditoria({
        accion: id ? 'editar' : 'crear', modulo: 'bajo_pedido', entidadId: ref.id,
        entidadNombre: `Bajo pedido #${folio(ref.id)} · ${datos.cliente?.nombre || ''}`,
        descripcion: `${id ? 'Editó' : 'Creó'} el pedido bajo pedido #${folio(ref.id)} de ${datos.cliente?.nombre || ''} por ${moneda.format(datos.total)}`,
        detalles: { total: datos.total, prendas: (datos.items || []).length }
    });
    return ref.id;
}

// Pago: se agrega al pedido y se registra como ingreso de Fábrica, juntos.
async function registrarPago(p, { monto, metodo, fecha, nota }) {
    const pagosPrevios = p.pagos || [];
    const pagadoAntes = pagadoDe(p);
    const tipo = pagadoAntes < anticipoDe(p) ? 'Anticipo' : (pagadoAntes + monto >= num(p.total) ? 'Saldo final' : 'Abono');
    const batch = writeBatch(db);
    const movRef = doc(collection(db, 'movimientosFabrica'));
    batch.set(movRef, {
        tipo: 'ingreso',
        concepto: `Bajo pedido #${folio(p.id)} · ${tipo} · ${p.cliente?.nombre || ''}`.trim(),
        monto,
        fecha: Timestamp.fromDate(fecha),
        tenantId: TENANT(),
        origen: 'bajo_pedido',
        pedidoBajoPedidoId: p.id,
        timestamp: serverTimestamp()
    });
    const pago = { monto, metodo, tipo, nota: nota || '', fecha: Timestamp.fromDate(fecha), movimientoId: movRef.id, registradoPor: datosAuditoria() };
    const cambios = { pagos: [...pagosPrevios, pago], updatedAt: serverTimestamp() };
    // Con el anticipo completo, arranca la fabricación sola.
    if (p.estado === 'esperando_anticipo' && pagadoAntes + monto >= anticipoDe(p)) cambios.estado = 'en_fabricacion';
    batch.update(doc(db, COLECCION, p.id), cambios);
    await batch.commit();
    registrarAuditoria({
        accion: 'editar', modulo: 'bajo_pedido', entidadId: p.id,
        entidadNombre: `Bajo pedido #${folio(p.id)} · ${p.cliente?.nombre || ''}`,
        descripcion: `Registró ${tipo.toLowerCase()} de ${moneda.format(monto)} (${metodo}) en el bajo pedido #${folio(p.id)}`,
        detalles: { monto, metodo, tipo }
    });
    return cambios.estado;
}

async function cambiarEstado(p, estado) {
    const batch = writeBatch(db);
    batch.update(doc(db, COLECCION, p.id), {
        estado, updatedAt: serverTimestamp(),
        ...(estado === 'entregado' ? { entregadoEn: serverTimestamp() } : {})
    });
    await batch.commit();
    registrarAuditoria({
        accion: 'editar', modulo: 'bajo_pedido', entidadId: p.id,
        entidadNombre: `Bajo pedido #${folio(p.id)} · ${p.cliente?.nombre || ''}`,
        descripcion: `Cambió el bajo pedido #${folio(p.id)} a "${ESTADOS[estado].label}"`,
        detalles: { estado }
    });
}

// ── Sección: lista ───────────────────────────────────────────────────────
function pintarSeccion() {
    const cont = document.getElementById('bp-lista');
    if (!cont) return;
    const activos = pedidos.filter(p => ACTIVOS.includes(p.estado));
    const conteo = {
        activos: activos.length,
        atrasados: activos.filter(p => (diasHasta(fechaDe(p)) ?? 1) < 0).length,
        entregados: pedidos.filter(p => p.estado === 'entregado').length,
        cancelados: pedidos.filter(p => p.estado === 'cancelado').length,
        todos: pedidos.length
    };
    document.querySelectorAll('#bp-filtros [data-filtro]').forEach(b => {
        b.classList.toggle('active', b.dataset.filtro === filtro);
        const n = b.querySelector('.bp-count'); if (n) n.textContent = conteo[b.dataset.filtro] ?? '';
    });
    const porCobrar = activos.reduce((s, p) => s + saldoDe(p), 0);
    const resumen = document.getElementById('bp-resumen');
    if (resumen) resumen.textContent = `${activos.length} activo${activos.length === 1 ? '' : 's'} · ${moneda.format(porCobrar)} por cobrar`;

    let lista = filtro === 'activos' ? ordenarActivos(activos)
        : filtro === 'atrasados' ? ordenarActivos(activos.filter(p => (diasHasta(fechaDe(p)) ?? 1) < 0))
        : filtro === 'todos' ? [...pedidos].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
        : pedidos.filter(p => p.estado === (filtro === 'entregados' ? 'entregado' : 'cancelado'))
            .sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
    const q = busqueda.trim().toLowerCase();
    if (q) lista = lista.filter(p => [p.cliente?.nombre, p.cliente?.celular, folio(p.id), ...(p.items || []).map(i => i.nombre)]
        .some(t => (t || '').toLowerCase().includes(q)));

    if (!lista.length) {
        cont.innerHTML = `<div class="bp-empty"><i class="bi bi-scissors"></i><strong>${pedidos.length ? 'Nada en este filtro' : 'Aún no hay pedidos bajo pedido'}</strong>
            <span>${pedidos.length ? 'Prueba con otro filtro o búsqueda.' : 'Crea el primero con "Nuevo pedido".'}</span></div>`;
        return;
    }
    cont.innerHTML = lista.map(tarjetaPedido).join('');
}

function tarjetaPedido(p) {
    const total = num(p.total), pagado = pagadoDe(p), saldo = saldoDe(p), anticipo = anticipoDe(p);
    const pct = total > 0 ? Math.min(100, Math.round(pagado / total * 100)) : 0;
    const pctAnt = total > 0 ? Math.min(100, Math.round(anticipo / total * 100)) : 0;
    const f = fechaDe(p);
    const items = p.items || [];
    const resumenItems = items.slice(0, 3).map(it =>
        `<li><strong>${num(it.cantidad)}×</strong> ${esc(it.nombre)}${it.personalizada ? ' <span class="bp-tag">Fuera de catálogo</span>' : ''}
         <small>${esc([it.color, it.talla].filter(Boolean).join(' · '))}</small></li>`).join('')
        + (items.length > 3 ? `<li class="text-muted small">+${items.length - 3} prenda(s) más</li>` : '');
    const activo = ACTIVOS.includes(p.estado);
    const acciones = [];
    if (activo && saldo > 0) acciones.push(`<button class="btn btn-sm btn-primary" data-accion="pago"><i class="bi bi-cash-coin me-1"></i>${pagado < anticipo ? 'Registrar anticipo' : 'Registrar pago'}</button>`);
    if (p.estado === 'en_fabricacion') acciones.push(`<button class="btn btn-sm btn-outline-secondary" data-accion="listo"><i class="bi bi-box-seam me-1"></i>Marcar listo</button>`);
    if (p.estado === 'listo') acciones.push(`<button class="btn btn-sm btn-success" data-accion="entregar"><i class="bi bi-check2-circle me-1"></i>Entregar</button>`);
    if (p.estado === 'esperando_anticipo' && pagado >= anticipo && total > 0) acciones.push(`<button class="btn btn-sm btn-outline-secondary" data-accion="fabricar"><i class="bi bi-scissors me-1"></i>Iniciar fabricación</button>`);
    const tel = (p.cliente?.celular || '').replace(/\D/g, '');
    return `
    <article class="bp-card ${activo && (diasHasta(f) ?? 1) < 0 ? 'is-late' : ''}" data-id="${p.id}">
        <div class="bp-card-head">
            <div>
                <div class="bp-card-title">${esc(p.cliente?.nombre || 'Sin nombre')} <span class="bp-folio">#${folio(p.id)}</span></div>
                <div class="bp-card-sub">${prendasDe(p)} prenda${prendasDe(p) === 1 ? '' : 's'}${f ? ` · Entrega ${fechaCorta.format(f)}` : ''}</div>
            </div>
            <div class="bp-card-chips">${chipEstado(p.estado)}${chipEntrega(p)}</div>
        </div>
        <ul class="bp-items">${resumenItems}</ul>
        <div class="bp-pay">
            <div class="bp-pay-bar" title="Pagado ${pct}% · anticipo ${p.porcentajeAnticipo}%">
                <span class="bp-pay-fill" style="width:${pct}%"></span>
                <span class="bp-pay-mark" style="left:${pctAnt}%"></span>
            </div>
            <div class="bp-pay-nums">
                <span>Pagado <strong>${moneda.format(pagado)}</strong> de ${moneda.format(total)}</span>
                <span>${saldo > 0 ? `Saldo <strong>${moneda.format(saldo)}</strong>` : '<strong class="text-success">Pagado completo</strong>'}</span>
            </div>
            ${pagado < anticipo && activo ? `<div class="bp-pay-hint">Anticipo (${p.porcentajeAnticipo}%): ${moneda.format(anticipo)} · faltan ${moneda.format(anticipo - pagado)} para empezar</div>` : ''}
        </div>
        <div class="bp-card-actions">
            ${acciones.join('')}
            <button class="btn btn-sm btn-outline-secondary" data-accion="ver"><i class="bi bi-eye me-1"></i>Ver</button>
            ${tel ? `<a class="btn btn-sm btn-outline-success" target="_blank" rel="noopener" href="https://wa.me/${tel.length === 10 ? '57' + tel : tel}" title="WhatsApp"><i class="bi bi-whatsapp"></i></a>` : ''}
        </div>
    </article>`;
}

// ── Dashboard: recordatorio ──────────────────────────────────────────────
function pintarDashboard() {
    const panel = document.getElementById('fdb-bajo-pedido');
    if (!panel) return;
    const activos = ordenarActivos(pedidos.filter(p => ACTIVOS.includes(p.estado)));
    if (!activos.length) { panel.hidden = true; return; }
    panel.hidden = false;
    const atrasados = activos.filter(p => (diasHasta(fechaDe(p)) ?? 1) < 0).length;
    const semana = activos.filter(p => { const d = diasHasta(fechaDe(p)); return d !== null && d >= 0 && d <= 7; }).length;
    const sinAnticipo = activos.filter(p => p.estado === 'esperando_anticipo').length;
    const porCobrar = activos.reduce((s, p) => s + saldoDe(p), 0);
    const prendas = activos.reduce((s, p) => s + prendasDe(p), 0);

    panel.classList.toggle('has-late', atrasados > 0);
    document.getElementById('fdb-bp-subtitulo').textContent =
        `${activos.length} pedido${activos.length === 1 ? '' : 's'} en curso · ${prendas} prenda${prendas === 1 ? '' : 's'}`;

    // Solo los avisos que importan (sin mostrar ceros)
    const hoy = activos.filter(p => diasHasta(fechaDe(p)) === 0).length;
    const semanaSinHoy = semana - hoy;
    const pill = (texto, clase, icono) => `<span class="fdb-bp-pill ${clase}"><i class="bi ${icono}"></i>${texto}</span>`;
    const pills = [];
    if (atrasados) pills.push(pill(`${atrasados} atrasado${atrasados === 1 ? '' : 's'}`, 'is-late', 'bi-exclamation-triangle-fill'));
    if (hoy) pills.push(pill(`${hoy} se entrega${hoy === 1 ? '' : 'n'} hoy`, 'is-today', 'bi-alarm'));
    if (semanaSinHoy) pills.push(pill(`${semanaSinHoy} esta semana`, 'is-soon', 'bi-calendar-event'));
    if (sinAnticipo) pills.push(pill(`${sinAnticipo} sin anticipo`, 'is-wait', 'bi-hourglass-split'));
    if (porCobrar > 0) pills.push(pill(`${moneda.format(porCobrar)} por cobrar`, 'is-money', 'bi-cash-coin'));
    if (!pills.length) pills.push(pill('Todo al día', 'is-ok', 'bi-check2-circle'));
    document.getElementById('fdb-bp-stats').innerHTML = pills.join('');

    const bloqueDia = (p) => {
        const f = fechaDe(p), d = diasHasta(f);
        if (d === null) return `<div class="fdb-bp-date is-none"><i class="bi bi-calendar-x"></i><small>Sin fecha</small></div>`;
        const mes = f.toLocaleDateString('es-CO', { month: 'short' }).replace('.', '');
        const clase = d < 0 ? 'is-late' : d === 0 ? 'is-today' : d <= 7 ? 'is-soon' : '';
        const texto = d < 0 ? `Hace ${-d} día${d === -1 ? '' : 's'}` : d === 0 ? 'HOY' : d === 1 ? 'Mañana' : `En ${d} días`;
        return `<div class="fdb-bp-date ${clase}"><span class="fdb-bp-day">${f.getDate()}</span><span class="fdb-bp-month">${mes}</span><small>${texto}</small></div>`;
    };
    document.getElementById('fdb-bp-lista').innerHTML = activos.slice(0, 6).map(p => {
        const total = num(p.total), pagado = pagadoDe(p), saldo = saldoDe(p);
        const pct = total > 0 ? Math.min(100, Math.round(pagado / total * 100)) : 0;
        const unicos = [...new Set((p.items || []).map(it => (it.nombre || '').trim()).filter(Boolean))];
        const nombres = unicos.slice(0, 2).map(esc).join(', ') + (unicos.length > 2 ? ` y ${unicos.length - 2} más` : '');
        return `<button type="button" class="fdb-bp-row" data-id="${p.id}">
            ${bloqueDia(p)}
            <span class="fdb-bp-main">
                <strong>${esc(p.cliente?.nombre || 'Sin nombre')}</strong>
                <small class="fdb-bp-items">${prendasDe(p)} prendas · ${nombres}</small>
                <span class="fdb-bp-meta">${chipEstado(p.estado)}<small>${saldo > 0 ? `Saldo <b>${moneda.format(saldo)}</b>` : '<b class="fdb-bp-paid"><i class="bi bi-check-circle-fill"></i> Pagado</b>'}</small></span>
                <span class="fdb-bp-pay"><span style="width:${pct}%"></span></span>
            </span>
        </button>`;
    }).join('') + (activos.length > 6 ? `<a href="#bajo-pedido" class="fdb-bp-more">+${activos.length - 6} pedidos más <i class="bi bi-arrow-right"></i></a>` : '');
}

function irASeccion() {
    if (window.adminShowSection) { window.adminShowSection('#bajo-pedido'); window.adminMarkActive?.('#bajo-pedido'); }
    else location.hash = '#bajo-pedido';
}

// ── Modal: crear / editar ────────────────────────────────────────────────
function catalogo() {
    const mapa = window.fabricaProductsMap;
    return mapa ? [...mapa.values()] : [];
}
function productoPorNombre(nombre) {
    const n = (nombre || '').trim().toLowerCase();
    return n ? catalogo().find(p => (p.nombre || '').trim().toLowerCase() === n) || null : null;
}

function filaItem(it = {}) {
    const prod = it.productoId ? window.fabricaProductsMap?.get(it.productoId) : productoPorNombre(it.nombre);
    return `
    <div class="bp-item-row">
        <div class="bp-item-main">
            <input type="text" class="form-control form-control-sm bp-i-nombre" list="bp-dl-productos" placeholder="Prenda (del catálogo o nueva)" value="${esc(it.nombre)}" required>
            <span class="bp-tag bp-i-tag" ${prod ? 'hidden' : ''}>Fuera de catálogo</span>
        </div>
        <input type="text" class="form-control form-control-sm bp-i-color" placeholder="Color" value="${esc(it.color)}" list="bp-dl-colores">
        <input type="text" class="form-control form-control-sm bp-i-talla" placeholder="Talla" value="${esc(it.talla)}" list="bp-dl-tallas">
        <input type="number" class="form-control form-control-sm bp-i-cant" min="1" step="1" placeholder="Cant." value="${it.cantidad || 1}" required>
        <input type="text" inputmode="numeric" class="form-control form-control-sm bp-i-precio" placeholder="Precio c/u" value="${it.precio ? it.precio : ''}" required>
        <button type="button" class="btn btn-sm btn-outline-danger bp-i-quitar" title="Quitar"><i class="bi bi-x-lg"></i></button>
        <input type="text" class="form-control form-control-sm bp-i-desc" placeholder="Detalles: tela, diseño, referencia, medidas… (opcional)" value="${esc(it.descripcion)}">
    </div>`;
}

function crearModales() {
    if (document.getElementById('bpModal')) return;
    document.body.insertAdjacentHTML('beforeend', `
    <datalist id="bp-dl-productos"></datalist><datalist id="bp-dl-colores"></datalist><datalist id="bp-dl-tallas"></datalist>
    <div class="modal fade" id="bpModal" tabindex="-1" aria-hidden="true">
      <div class="modal-dialog modal-lg modal-dialog-scrollable modal-fullscreen-sm-down">
        <form class="modal-content" id="bp-form" novalidate>
          <div class="modal-header">
            <h1 class="modal-title fs-5" id="bp-modal-title"><i class="bi bi-scissors me-2"></i>Nuevo pedido bajo pedido</h1>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <input type="hidden" id="bp-id">
            <h6 class="bp-form-sec">Cliente</h6>
            <div class="row g-2 mb-3">
              <div class="col-sm-6"><input type="text" class="form-control" id="bp-cli-nombre" list="bp-dl-clientes" placeholder="Nombre del cliente" required></div>
              <div class="col-sm-6"><input type="tel" class="form-control" id="bp-cli-celular" placeholder="Celular / WhatsApp"></div>
              <datalist id="bp-dl-clientes"></datalist>
            </div>

            <div class="d-flex align-items-center justify-content-between">
              <h6 class="bp-form-sec mb-0">Prendas</h6>
              <button type="button" class="btn btn-sm btn-outline-primary" id="bp-add-item"><i class="bi bi-plus-lg me-1"></i>Agregar prenda</button>
            </div>
            <small class="text-muted d-block mb-2">Escribe el nombre: si está en el catálogo se completa el precio; si no, queda como prenda <strong>fuera de catálogo</strong>.</small>
            <div id="bp-items"></div>

            <div class="row g-2 mt-2">
              <div class="col-6 col-sm-4">
                <label class="form-label small mb-1" for="bp-anticipo">Anticipo para empezar</label>
                <div class="input-group input-group-sm">
                  <input type="number" class="form-control" id="bp-anticipo" min="0" max="100" step="5" value="${ANTICIPO_DEFECTO}">
                  <span class="input-group-text">%</span>
                </div>
              </div>
              <div class="col-6 col-sm-4">
                <label class="form-label small mb-1" for="bp-fecha">Fecha de entrega</label>
                <input type="date" class="form-control form-control-sm" id="bp-fecha">
              </div>
              <div class="col-sm-4 bp-totals">
                <div>Total <strong id="bp-total">$0</strong></div>
                <div class="small text-muted">Anticipo <strong id="bp-total-anticipo">$0</strong></div>
              </div>
            </div>
            <label class="form-label small mt-3 mb-1" for="bp-notas">Notas</label>
            <textarea class="form-control form-control-sm" id="bp-notas" rows="2" placeholder="Acuerdos con el cliente, empaque, envío…"></textarea>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-danger me-auto" id="bp-cancelar-pedido" hidden><i class="bi bi-x-circle me-1"></i>Cancelar pedido</button>
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cerrar</button>
            <button type="submit" class="btn btn-primary" id="bp-guardar"><i class="bi bi-save me-1"></i>Guardar pedido</button>
          </div>
        </form>
      </div>
    </div>

    <div class="modal fade" id="bpPagoModal" tabindex="-1" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered">
        <form class="modal-content" id="bp-pago-form">
          <div class="modal-header">
            <h1 class="modal-title fs-5"><i class="bi bi-cash-coin me-2"></i><span id="bp-pago-title">Registrar pago</span></h1>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div class="bp-pago-info" id="bp-pago-info"></div>
            <label class="form-label small mb-1" for="bp-pago-monto">Monto</label>
            <input type="text" inputmode="numeric" class="form-control mb-1" id="bp-pago-monto" required>
            <div class="d-flex gap-2 flex-wrap mb-3" id="bp-pago-rapidos"></div>
            <div class="row g-2">
              <div class="col-6">
                <label class="form-label small mb-1" for="bp-pago-metodo">Método</label>
                <select class="form-select form-select-sm" id="bp-pago-metodo">${METODOS.map(m => `<option>${m}</option>`).join('')}</select>
              </div>
              <div class="col-6">
                <label class="form-label small mb-1" for="bp-pago-fecha">Fecha</label>
                <input type="date" class="form-control form-control-sm" id="bp-pago-fecha">
              </div>
            </div>
            <input type="text" class="form-control form-control-sm mt-2" id="bp-pago-nota" placeholder="Nota (opcional)">
            <small class="text-muted d-block mt-2"><i class="bi bi-info-circle me-1"></i>Se registra también como ingreso en Gastos e Ingresos.</small>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="bp-pago-guardar">Registrar</button>
          </div>
        </form>
      </div>
    </div>

    <div class="modal fade" id="bpVerModal" tabindex="-1" aria-hidden="true">
      <div class="modal-dialog modal-lg modal-dialog-scrollable modal-fullscreen-sm-down">
        <div class="modal-content">
          <div class="modal-header">
            <h1 class="modal-title fs-5" id="bp-ver-title">Pedido</h1>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body" id="bp-ver-body"></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary me-auto" id="bp-ver-editar"><i class="bi bi-pencil me-1"></i>Editar</button>
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cerrar</button>
          </div>
        </div>
      </div>
    </div>`);

    const itemsCont = document.getElementById('bp-items');
    document.getElementById('bp-add-item').addEventListener('click', () => {
        itemsCont.insertAdjacentHTML('beforeend', filaItem());
        itemsCont.lastElementChild.querySelector('.bp-i-nombre').focus();
        recalcular();
    });
    itemsCont.addEventListener('click', (e) => {
        const quitar = e.target.closest('.bp-i-quitar');
        if (!quitar) return;
        quitar.closest('.bp-item-row').remove();
        if (!itemsCont.children.length) itemsCont.insertAdjacentHTML('beforeend', filaItem());
        recalcular();
    });
    itemsCont.addEventListener('input', (e) => {
        const fila = e.target.closest('.bp-item-row');
        if (e.target.classList.contains('bp-i-nombre')) {
            const prod = productoPorNombre(e.target.value);
            fila.querySelector('.bp-i-tag').hidden = !!prod || !e.target.value.trim();
            const precio = fila.querySelector('.bp-i-precio');
            if (prod && !precio.value) precio.value = num(prod.precioMayor) || '';
        }
        if (e.target.classList.contains('bp-i-precio')) {
            const v = num(e.target.value);
            e.target.value = v ? v.toLocaleString('es-CO') : '';
        }
        recalcular();
    });
    // Sugerencias de talla/color del producto elegido
    itemsCont.addEventListener('focusin', (e) => {
        if (!e.target.matches('.bp-i-color, .bp-i-talla')) return;
        const prod = productoPorNombre(e.target.closest('.bp-item-row').querySelector('.bp-i-nombre').value);
        const vars = prod?.variaciones || [];
        const colores = [...new Set(vars.map(v => v.color).filter(Boolean))];
        const tallas = [...new Set(vars.map(v => v.talla).filter(Boolean))];
        document.getElementById('bp-dl-colores').innerHTML = colores.map(c => `<option value="${esc(c)}">`).join('');
        document.getElementById('bp-dl-tallas').innerHTML = (tallas.length ? tallas : ['XS', 'S', 'M', 'L', 'XL', 'Única']).map(t => `<option value="${esc(t)}">`).join('');
    });
    document.getElementById('bp-anticipo').addEventListener('input', recalcular);
    document.getElementById('bp-form').addEventListener('submit', enviarFormulario);
    document.getElementById('bp-cancelar-pedido').addEventListener('click', async () => {
        const p = pedidos.find(x => x.id === document.getElementById('bp-id').value);
        if (!p) return;
        const pagado = pagadoDe(p);
        if (!confirm(`¿Cancelar el pedido de ${p.cliente?.nombre}?` + (pagado ? `\n\nYa pagó ${moneda.format(pagado)}. Si le devuelves el dinero, regístralo como gasto en Gastos e Ingresos.` : ''))) return;
        try {
            await cambiarEstado(p, 'cancelado');
            bootstrap.Modal.getInstance(document.getElementById('bpModal'))?.hide();
            toast('Pedido cancelado', 'info');
        } catch (err) { console.error(err); toast('No se pudo cancelar: ' + (err.code || err.message), 'error'); }
    });

    // Pago
    const montoIn = document.getElementById('bp-pago-monto');
    montoIn.addEventListener('input', () => { const v = num(montoIn.value); montoIn.value = v ? v.toLocaleString('es-CO') : ''; });
    document.getElementById('bp-pago-rapidos').addEventListener('click', (e) => {
        const b = e.target.closest('[data-monto]'); if (!b) return;
        montoIn.value = num(b.dataset.monto).toLocaleString('es-CO');
    });
    document.getElementById('bp-pago-form').addEventListener('submit', enviarPago);

    document.getElementById('bp-ver-editar').addEventListener('click', () => {
        const id = document.getElementById('bpVerModal').dataset.id;
        bootstrap.Modal.getInstance(document.getElementById('bpVerModal'))?.hide();
        abrirFormulario(pedidos.find(p => p.id === id));
    });
}

function leerItems() {
    return [...document.querySelectorAll('#bp-items .bp-item-row')].map(f => {
        const nombre = f.querySelector('.bp-i-nombre').value.trim();
        const prod = productoPorNombre(nombre);
        return {
            productoId: prod?.id || null,
            nombre,
            personalizada: !prod,
            color: f.querySelector('.bp-i-color').value.trim(),
            talla: f.querySelector('.bp-i-talla').value.trim(),
            cantidad: Math.max(0, Math.round(num(f.querySelector('.bp-i-cant').value))),
            precio: num(f.querySelector('.bp-i-precio').value),
            descripcion: f.querySelector('.bp-i-desc').value.trim()
        };
    }).filter(it => it.nombre || it.cantidad > 1 || it.precio);
}

function recalcular() {
    const total = totalDe(leerItems());
    const pct = Math.min(100, Math.max(0, num(document.getElementById('bp-anticipo').value)));
    document.getElementById('bp-total').textContent = moneda.format(total);
    document.getElementById('bp-total-anticipo').textContent = moneda.format(Math.round(total * pct / 100));
}

function llenarSugerencias() {
    document.getElementById('bp-dl-productos').innerHTML = catalogo()
        .map(p => p.nombre).filter(Boolean).sort((a, b) => a.localeCompare(b))
        .map(n => `<option value="${esc(n)}">`).join('');
    const clientes = new Map();
    pedidos.forEach(p => { if (p.cliente?.nombre) clientes.set(p.cliente.nombre, p.cliente.celular || ''); });
    document.getElementById('bp-dl-clientes').innerHTML = [...clientes.keys()].map(n => `<option value="${esc(n)}">`).join('');
}

function abrirFormulario(p = null) {
    crearModales();
    llenarSugerencias();
    document.getElementById('bp-id').value = p?.id || '';
    document.getElementById('bp-modal-title').innerHTML = p
        ? `<i class="bi bi-pencil me-2"></i>Editar pedido #${folio(p.id)}`
        : '<i class="bi bi-scissors me-2"></i>Nuevo pedido bajo pedido';
    document.getElementById('bp-cli-nombre').value = p?.cliente?.nombre || '';
    document.getElementById('bp-cli-celular').value = p?.cliente?.celular || '';
    document.getElementById('bp-anticipo').value = p ? num(p.porcentajeAnticipo) : ANTICIPO_DEFECTO;
    const f = p ? fechaDe(p) : null;
    document.getElementById('bp-fecha').value = f ? `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}` : '';
    document.getElementById('bp-notas').value = p?.notas || '';
    document.getElementById('bp-items').innerHTML = (p?.items?.length ? p.items : [{}]).map(filaItem).join('');
    document.getElementById('bp-cancelar-pedido').hidden = !(p && ACTIVOS.includes(p.estado));
    const bloqueado = p && !ACTIVOS.includes(p.estado);
    document.getElementById('bp-guardar').disabled = !!bloqueado;
    recalcular();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('bpModal')).show();
}

async function enviarFormulario(e) {
    e.preventDefault();
    const id = document.getElementById('bp-id').value || null;
    const nombre = document.getElementById('bp-cli-nombre').value.trim();
    const items = leerItems();
    if (!nombre) { toast('Escribe el nombre del cliente.', 'warning'); return; }
    if (!items.length) { toast('Agrega al menos una prenda.', 'warning'); return; }
    const malos = items.filter(it => !it.nombre || it.cantidad < 1 || it.precio <= 0);
    if (malos.length) { toast('Cada prenda necesita nombre, cantidad y precio.', 'warning'); return; }
    const fechaStr = document.getElementById('bp-fecha').value;
    const [y, m, d] = fechaStr ? fechaStr.split('-').map(Number) : [];
    const total = totalDe(items);
    const previo = id ? pedidos.find(p => p.id === id) : null;
    if (previo && pagadoDe(previo) > total) { toast(`El cliente ya pagó ${moneda.format(pagadoDe(previo))}; el total no puede quedar por debajo.`, 'warning'); return; }

    const datos = {
        cliente: { nombre, celular: document.getElementById('bp-cli-celular').value.trim() },
        items,
        total,
        porcentajeAnticipo: Math.min(100, Math.max(0, num(document.getElementById('bp-anticipo').value))),
        fechaEntrega: fechaStr ? Timestamp.fromDate(new Date(y, m - 1, d, 12)) : null,
        notas: document.getElementById('bp-notas').value.trim()
    };
    const btn = document.getElementById('bp-guardar');
    btn.disabled = true;
    try {
        await guardarPedido(id, datos);
        bootstrap.Modal.getInstance(document.getElementById('bpModal'))?.hide();
        toast(id ? 'Pedido actualizado' : 'Pedido creado. Registra el anticipo cuando el cliente pague.', 'success');
    } catch (err) {
        console.error('Error al guardar bajo pedido:', err);
        toast(err.code === 'permission-denied'
            ? 'La base de datos no permitió guardar. ¿Ya publicaste las reglas nuevas de Firestore?'
            : 'No se pudo guardar: ' + (err.message || err.code), 'error');
    } finally { btn.disabled = false; }
}

function abrirPago(p) {
    crearModales();
    const total = num(p.total), pagado = pagadoDe(p), saldo = saldoDe(p), anticipo = anticipoDe(p);
    const faltaAnticipo = Math.max(0, anticipo - pagado);
    const modal = document.getElementById('bpPagoModal');
    modal.dataset.id = p.id;
    document.getElementById('bp-pago-title').textContent = faltaAnticipo > 0 ? 'Registrar anticipo' : 'Registrar pago';
    document.getElementById('bp-pago-info').innerHTML = `
        <div><strong>${esc(p.cliente?.nombre)}</strong> · #${folio(p.id)}</div>
        <div class="small">Total ${moneda.format(total)} · Pagado ${moneda.format(pagado)} · <strong>Saldo ${moneda.format(saldo)}</strong></div>`;
    const rapidos = [];
    if (faltaAnticipo > 0) rapidos.push([`Anticipo ${p.porcentajeAnticipo}%`, faltaAnticipo]);
    rapidos.push(['Saldo completo', saldo]);
    document.getElementById('bp-pago-rapidos').innerHTML = rapidos.map(([l, v]) =>
        `<button type="button" class="btn btn-sm btn-outline-secondary" data-monto="${v}">${l}: ${moneda.format(v)}</button>`).join('');
    document.getElementById('bp-pago-monto').value = (faltaAnticipo || saldo).toLocaleString('es-CO');
    const hoy = new Date();
    document.getElementById('bp-pago-fecha').value = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    document.getElementById('bp-pago-nota').value = '';
    bootstrap.Modal.getOrCreateInstance(modal).show();
}

async function enviarPago(e) {
    e.preventDefault();
    const p = pedidos.find(x => x.id === document.getElementById('bpPagoModal').dataset.id);
    if (!p) return;
    const monto = Math.round(num(document.getElementById('bp-pago-monto').value));
    const saldo = saldoDe(p);
    if (monto <= 0) { toast('Escribe el monto.', 'warning'); return; }
    if (monto > saldo) { toast(`El monto supera el saldo (${moneda.format(saldo)}).`, 'warning'); return; }
    const fs = document.getElementById('bp-pago-fecha').value;
    const [y, m, d] = fs ? fs.split('-').map(Number) : [];
    const fecha = fs ? new Date(y, m - 1, d, new Date().getHours(), new Date().getMinutes()) : new Date();
    const btn = document.getElementById('bp-pago-guardar');
    btn.disabled = true;
    try {
        const nuevoEstado = await registrarPago(p, {
            monto, fecha,
            metodo: document.getElementById('bp-pago-metodo').value,
            nota: document.getElementById('bp-pago-nota').value.trim()
        });
        bootstrap.Modal.getInstance(document.getElementById('bpPagoModal'))?.hide();
        toast(nuevoEstado === 'en_fabricacion'
            ? `Anticipo registrado: ${moneda.format(monto)}. El pedido pasó a "En fabricación".`
            : `Pago registrado: ${moneda.format(monto)}`, 'success');
    } catch (err) {
        console.error('Error al registrar pago:', err);
        toast(err.code === 'permission-denied'
            ? 'La base de datos no permitió guardar el pago. ¿Ya publicaste las reglas nuevas de Firestore?'
            : 'No se pudo registrar el pago: ' + (err.message || err.code), 'error');
    } finally { btn.disabled = false; }
}

function abrirDetalle(p) {
    crearModales();
    const modal = document.getElementById('bpVerModal');
    modal.dataset.id = p.id;
    const f = fechaDe(p);
    document.getElementById('bp-ver-title').innerHTML = `${esc(p.cliente?.nombre)} <span class="bp-folio">#${folio(p.id)}</span>`;
    const filas = (p.items || []).map(it => `
        <tr><td>${esc(it.nombre)}${it.personalizada ? ' <span class="bp-tag">Fuera de catálogo</span>' : ''}
            ${it.descripcion ? `<div class="small text-muted">${esc(it.descripcion)}</div>` : ''}</td>
            <td>${esc(it.color || '—')}</td><td>${esc(it.talla || '—')}</td>
            <td class="text-end">${num(it.cantidad)}</td><td class="text-end">${moneda.format(num(it.precio))}</td>
            <td class="text-end">${moneda.format(num(it.precio) * num(it.cantidad))}</td></tr>`).join('');
    const pagos = (p.pagos || []).map(pg => `
        <li><span>${pg.fecha?.toDate ? pg.fecha.toDate().toLocaleDateString('es-CO') : ''} · ${esc(pg.tipo)} · ${esc(pg.metodo)}${pg.nota ? ' · ' + esc(pg.nota) : ''}</span>
            <strong>${moneda.format(num(pg.monto))}</strong></li>`).join('');
    document.getElementById('bp-ver-body').innerHTML = `
        <div class="d-flex flex-wrap gap-2 mb-3">${chipEstado(p.estado)}${chipEntrega(p)}</div>
        <div class="bp-ver-grid">
            <div><small>Celular</small><strong>${esc(p.cliente?.celular || '—')}</strong></div>
            <div><small>Entrega</small><strong>${f ? f.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Sin fecha'}</strong></div>
            <div><small>Total</small><strong>${moneda.format(num(p.total))}</strong></div>
            <div><small>Anticipo (${num(p.porcentajeAnticipo)}%)</small><strong>${moneda.format(anticipoDe(p))}</strong></div>
            <div><small>Pagado</small><strong>${moneda.format(pagadoDe(p))}</strong></div>
            <div><small>Saldo</small><strong>${moneda.format(saldoDe(p))}</strong></div>
        </div>
        <div class="table-responsive mt-3"><table class="table table-sm align-middle">
            <thead><tr><th>Prenda</th><th>Color</th><th>Talla</th><th class="text-end">Cant.</th><th class="text-end">Precio</th><th class="text-end">Subtotal</th></tr></thead>
            <tbody>${filas}</tbody></table></div>
        <h6 class="bp-form-sec">Pagos</h6>
        ${pagos ? `<ul class="bp-pagos">${pagos}</ul>` : '<p class="text-muted small">Aún no hay pagos.</p>'}
        ${p.notas ? `<h6 class="bp-form-sec">Notas</h6><p class="small" style="white-space:pre-wrap">${esc(p.notas)}</p>` : ''}`;
    document.getElementById('bp-ver-editar').hidden = !ACTIVOS.includes(p.estado);
    bootstrap.Modal.getOrCreateInstance(modal).show();
}

async function accionTarjeta(e) {
    const btn = e.target.closest('[data-accion]');
    const card = e.target.closest('.bp-card');
    if (!btn || !card) return;
    const p = pedidos.find(x => x.id === card.dataset.id);
    if (!p) return;
    const accion = btn.dataset.accion;
    if (accion === 'ver') return abrirDetalle(p);
    if (accion === 'pago') return abrirPago(p);
    try {
        if (accion === 'fabricar') await cambiarEstado(p, 'en_fabricacion');
        if (accion === 'listo') {
            await cambiarEstado(p, 'listo');
            toast(saldoDe(p) > 0 ? `Listo. Recuerda cobrar el saldo: ${moneda.format(saldoDe(p))}` : 'Pedido listo para entregar');
        }
        if (accion === 'entregar') {
            if (saldoDe(p) > 0) {
                toast(`Antes de entregar falta cobrar ${moneda.format(saldoDe(p))}.`, 'warning');
                return abrirPago(p);
            }
            if (!confirm(`¿Confirmas que ${p.cliente?.nombre} recibió su pedido?`)) return;
            await cambiarEstado(p, 'entregado');
            toast('Pedido entregado 🎉');
        }
    } catch (err) {
        console.error(err);
        toast('No se pudo actualizar: ' + (err.code || err.message), 'error');
    }
}

// ── Arranque ─────────────────────────────────────────────────────────────
function prepararUI() {
    document.getElementById('bp-btn-nuevo')?.addEventListener('click', () => abrirFormulario());
    document.getElementById('bp-lista')?.addEventListener('click', accionTarjeta);
    document.getElementById('bp-filtros')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-filtro]'); if (!b) return;
        filtro = b.dataset.filtro; pintarSeccion();
    });
    document.getElementById('bp-buscar')?.addEventListener('input', (e) => { busqueda = e.target.value; pintarSeccion(); });
    document.getElementById('fdb-bajo-pedido')?.addEventListener('click', (e) => {
        const fila = e.target.closest('.fdb-bp-row');
        if (fila) {
            const p = pedidos.find(x => x.id === fila.dataset.id);
            if (p) { irASeccion(); abrirDetalle(p); }
            return;
        }
        if (e.target.closest(".fdb-bp-ver, .fdb-bp-more")) { e.preventDefault(); irASeccion(); }
    });
}

function iniciar() {
    if (iniciado || !puedeUsar()) return;
    iniciado = true;
    onSnapshot(query(collection(db, COLECCION), where('tenantId', '==', TENANT())), (snap) => {
        pedidos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        pintarSeccion();
        pintarDashboard();
        // Para el Dashboard: cada pago cuenta como dinero recibido el día en
        // que entró (ver calcularVentasFabrica en admin-fabrica.js).
        window.bajoPedidoPagos = pedidos.flatMap(p => (p.pagos || []).map(pg => ({
            fecha: pg.fecha?.toDate ? pg.fecha.toDate() : null,
            monto: num(pg.monto)
        }))).filter(pg => pg.fecha && pg.monto > 0);
        window.dispatchEvent(new Event('bajoPedido:pagos'));
    }, (err) => {
        console.error('Bajo pedido: no se pudo cargar', err);
        const cont = document.getElementById('bp-lista');
        if (cont) cont.innerHTML = `<div class="bp-empty"><i class="bi bi-exclamation-triangle"></i><strong>No se pudieron cargar los pedidos</strong>
            <span>${err.code === 'permission-denied' ? 'Falta publicar las reglas nuevas de Firestore (pedidosBajoPedido).' : esc(err.message)}</span></div>`;
        iniciado = false;
    });
}

prepararUI();
onAuthStateChanged(getAuth(), (user) => { if (user) iniciar(); });
window.addEventListener('adminAuthReady', iniciar);
