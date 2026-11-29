/**
 * reset-inventario.js — Botón TEMPORAL "Inventario en 0" (Productos, Boutique)
 *
 * Para hacer el conteo físico de inventario: pone el stock de todos los
 * productos de la tienda en 0, para luego cargar lo contado.
 *
 * Seguridad:
 *  - Solo lo ven Administrador y Super Admin.
 *  - Antes de tocar nada descarga un RESPALDO (.json) con el stock actual.
 *  - Hay que escribir una frase para confirmar.
 *  - "Restaurar respaldo" vuelve a poner el stock del archivo descargado.
 *  - Queda registrado en Auditoría.
 *
 * PARA QUITARLO: borrar la línea
 *   <script type="module" src="src/admin/reset-inventario.js?v=1"></script>
 * de admin.html (y, si se quiere, este archivo). No toca nada más.
 */
import { doc, writeBatch } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { registrarAuditoria } from '../../auditoria.js?v=1.1.0';

const FRASE = 'INVENTARIO EN 0';
const TAMANO_LOTE = 100;

// Misma tienda (ver esTiendaPrincipal en firestore.rules)
const esTiendaPrincipal = (t) => t == null || t === '' || t === 'boutique' || t === 'tenant_mishell_001';
const mismaEmpresa = (a, b) => a === b || (esTiendaPrincipal(a) && esTiendaPrincipal(b));
const empresaActual = () => window.expectedTenantId || window.appContext?.tenantId || 'boutique';

const toast = (msg, tipo = 'success') => (window.showToast ? window.showToast(msg, tipo) : alert(msg));
const fmt = new Intl.NumberFormat('es-CO');

function puedeUsarlo() {
    const ctx = window.appContext;
    return !!ctx && (ctx.isSuperAdmin || ctx.rol === 'ADMIN');
}

const tieneVariaciones = (p) => Array.isArray(p.variaciones) && p.variaciones.length > 0;
const unidadesDe = (p) => tieneVariaciones(p)
    ? p.variaciones.reduce((s, v) => s + (parseInt(v.stock, 10) || 0), 0)
    : (parseInt(p.stock, 10) || 0);

// Productos de ESTA tienda (la colección 'productos' puede tener otras empresas)
function productosDeLaTienda() {
    const mapa = window.localProductsMap;
    if (!mapa) return [];
    const empresa = empresaActual();
    return [...mapa.entries()]
        .filter(([, p]) => mismaEmpresa(p.tenantId ?? null, empresa))
        .map(([id, p]) => ({ id, ...p }));
}

function descargarRespaldo(productos) {
    const ahora = new Date();
    const datos = {
        tipo: 'respaldo-stock-boutique',
        version: 1,
        fecha: ahora.toISOString(),
        empresa: empresaActual(),
        productos: productos.map(p => ({
            id: p.id,
            nombre: p.nombre || '',
            stock: tieneVariaciones(p) ? null : (parseInt(p.stock, 10) || 0),
            variaciones: tieneVariaciones(p)
                ? p.variaciones.map(v => ({ talla: v.talla || '', color: v.color || '', stock: parseInt(v.stock, 10) || 0 }))
                : null
        }))
    };
    const blob = new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const sello = ahora.toISOString().slice(0, 16).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `respaldo-inventario-${sello}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Escribe cambios [{ id, datos }] en lotes; avisa el avance.
async function escribirEnLotes(cambios, alAvanzar) {
    let hechos = 0;
    for (let i = 0; i < cambios.length; i += TAMANO_LOTE) {
        const lote = writeBatch(window.db);
        cambios.slice(i, i + TAMANO_LOTE).forEach(({ id, datos }) => lote.update(doc(window.db, 'productos', id), datos));
        await lote.commit();
        hechos = Math.min(cambios.length, i + TAMANO_LOTE);
        alAvanzar?.(hechos, cambios.length);
    }
    return hechos;
}

// ── UI ─────────────────────────────────────────────────────────────────
function crearModal() {
    document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade" id="resetInventarioModal" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header">
                    <h1 class="modal-title fs-5"><i class="bi bi-arrow-counterclockwise me-2"></i>Inventario en 0</h1>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body">
                    <div class="alert alert-danger small mb-3">
                        <strong>Esto pone en 0 el stock de todos los productos de la tienda</strong>
                        (todas las tallas y colores). Los productos, precios y fotos no se tocan.
                        Mientras tanto el catálogo los mostrará agotados.
                    </div>
                    <p class="mb-2" id="ri-resumen">Calculando…</p>
                    <p class="small text-muted mb-3">
                        Antes de empezar se descargará un <strong>respaldo</strong> con el stock actual.
                        Guárdalo: con él puedes deshacer todo desde "Restaurar respaldo".
                    </p>
                    <label for="ri-frase" class="form-label small">Para confirmar escribe <strong>${FRASE}</strong>:</label>
                    <input type="text" class="form-control" id="ri-frase" autocomplete="off" autocapitalize="characters">
                    <div class="progress mt-3 d-none" id="ri-progreso" role="progressbar" style="height:8px">
                        <div class="progress-bar bg-danger" style="width:0%"></div>
                    </div>
                    <small class="text-muted d-block mt-1" id="ri-estado"></small>
                    <hr>
                    <div class="d-flex align-items-center justify-content-between gap-2 flex-wrap">
                        <small class="text-muted">¿Te equivocaste? Vuelve a poner el stock del respaldo.</small>
                        <label class="btn btn-outline-secondary btn-sm mb-0">
                            <i class="bi bi-upload me-1"></i>Restaurar respaldo
                            <input type="file" accept="application/json,.json" id="ri-archivo" hidden>
                        </label>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                    <button type="button" class="btn btn-danger" id="ri-confirmar" disabled>
                        <i class="bi bi-arrow-counterclockwise me-1"></i>Poner todo en 0
                    </button>
                </div>
            </div>
        </div>
    </div>`);

    const modalEl = document.getElementById('resetInventarioModal');
    const frase = document.getElementById('ri-frase');
    const btn = document.getElementById('ri-confirmar');
    frase.addEventListener('input', () => {
        btn.disabled = frase.value.trim().toUpperCase() !== FRASE;
    });
    modalEl.addEventListener('show.bs.modal', () => {
        frase.value = '';
        btn.disabled = true;
        document.getElementById('ri-progreso').classList.add('d-none');
        document.getElementById('ri-estado').textContent = '';
        const productos = productosDeLaTienda();
        const conStock = productos.filter(p => unidadesDe(p) !== 0);
        const unidades = productos.reduce((s, p) => s + unidadesDe(p), 0);
        document.getElementById('ri-resumen').innerHTML = productos.length
            ? `Se pondrán en 0 <strong>${fmt.format(conStock.length)}</strong> productos con stock
               (<strong>${fmt.format(unidades)}</strong> unidades en total) de ${fmt.format(productos.length)} productos.`
            : 'Los productos todavía se están cargando. Cierra y vuelve a abrir en unos segundos.';
    });
    btn.addEventListener('click', ejecutarReset);
    document.getElementById('ri-archivo').addEventListener('change', restaurarRespaldo);
    return modalEl;
}

function progreso(hechos, total, texto) {
    const barra = document.getElementById('ri-progreso');
    barra.classList.remove('d-none');
    barra.querySelector('.progress-bar').style.width = `${Math.round((hechos / Math.max(total, 1)) * 100)}%`;
    document.getElementById('ri-estado').textContent = `${texto} ${fmt.format(hechos)} de ${fmt.format(total)}…`;
}

function bloquear(si) {
    document.querySelectorAll('#resetInventarioModal button, #resetInventarioModal input').forEach(el => { el.disabled = si; });
}

async function ejecutarReset() {
    if (!puedeUsarlo()) { toast('Solo el administrador puede hacer esto.', 'error'); return; }
    const productos = productosDeLaTienda();
    if (!productos.length) { toast('Los productos aún no cargan. Intenta de nuevo.', 'warning'); return; }

    const cambios = productos
        .filter(p => unidadesDe(p) !== 0 || (tieneVariaciones(p) && p.variaciones.some(v => (parseInt(v.stock, 10) || 0) !== 0)))
        .map(p => ({
            id: p.id,
            datos: tieneVariaciones(p)
                ? { variaciones: p.variaciones.map(v => ({ ...v, stock: 0 })) }
                : { stock: 0 }
        }));
    if (!cambios.length) { toast('Todos los productos ya están en 0.', 'info'); return; }

    const unidades = productos.reduce((s, p) => s + unidadesDe(p), 0);
    descargarRespaldo(productos);

    bloquear(true);
    try {
        await escribirEnLotes(cambios, (h, t) => progreso(h, t, 'Poniendo en 0:'));
        registrarAuditoria({
            accion: 'stock',
            modulo: 'stock',
            entidadId: 'inventario-en-0',
            entidadNombre: 'Inventario completo',
            descripcion: `Puso en 0 el inventario de ${cambios.length} productos (${unidades} unidades) para el conteo de inventario`,
            detalles: { productos: cambios.length, unidades }
        });
        toast(`Listo: ${fmt.format(cambios.length)} productos quedaron en 0.`, 'success');
        bootstrap.Modal.getInstance(document.getElementById('resetInventarioModal'))?.hide();
    } catch (error) {
        console.error('Error al poner el inventario en 0:', error);
        document.getElementById('ri-estado').textContent =
            `Se detuvo por un error (${error.code || error.message}). Algunos productos pueden haber quedado en 0 y otros no: ` +
            'vuelve a intentarlo, o usa "Restaurar respaldo" con el archivo descargado.';
        toast('No se pudo terminar de poner el inventario en 0.', 'error');
    } finally {
        bloquear(false);
        const frase = document.getElementById('ri-frase');
        frase.value = '';
        document.getElementById('ri-confirmar').disabled = true;
    }
}

async function restaurarRespaldo(e) {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    if (!puedeUsarlo()) { toast('Solo el administrador puede hacer esto.', 'error'); return; }

    let datos;
    try {
        datos = JSON.parse(await archivo.text());
    } catch {
        toast('Ese archivo no es un respaldo válido.', 'error');
        return;
    }
    if (datos?.tipo !== 'respaldo-stock-boutique' || !Array.isArray(datos.productos)) {
        toast('Ese archivo no es un respaldo de inventario de la boutique.', 'error');
        return;
    }

    const mapa = window.localProductsMap;
    const cambios = [];
    let unidades = 0;
    datos.productos.forEach(r => {
        const actual = mapa?.get(r.id);
        if (!actual) return; // el producto ya no existe
        if (Array.isArray(r.variaciones) && tieneVariaciones(actual)) {
            const variaciones = actual.variaciones.map(v => {
                const guardada = r.variaciones.find(x => (x.talla || '') === (v.talla || '') && (x.color || '') === (v.color || ''));
                return guardada ? { ...v, stock: guardada.stock } : v;
            });
            unidades += r.variaciones.reduce((s, v) => s + (v.stock || 0), 0);
            cambios.push({ id: r.id, datos: { variaciones } });
        } else if (r.stock != null && !tieneVariaciones(actual)) {
            unidades += r.stock;
            cambios.push({ id: r.id, datos: { stock: r.stock } });
        }
    });
    if (!cambios.length) { toast('No hay productos del respaldo para restaurar.', 'warning'); return; }

    const fecha = new Date(datos.fecha).toLocaleString('es-CO');
    if (!confirm(`¿Restaurar el stock del respaldo del ${fecha}?\n\n${cambios.length} productos (${unidades} unidades) volverán a tener el stock de ese momento. ` +
        'Lo que hayas contado o vendido después en esos productos se reemplaza.')) return;

    bloquear(true);
    try {
        await escribirEnLotes(cambios, (h, t) => progreso(h, t, 'Restaurando:'));
        registrarAuditoria({
            accion: 'stock',
            modulo: 'stock',
            entidadId: 'inventario-restaurado',
            entidadNombre: 'Inventario completo',
            descripcion: `Restauró el stock de ${cambios.length} productos (${unidades} unidades) desde el respaldo del ${fecha}`,
            detalles: { productos: cambios.length, unidades, respaldo: datos.fecha }
        });
        toast(`Stock restaurado en ${fmt.format(cambios.length)} productos.`, 'success');
        bootstrap.Modal.getInstance(document.getElementById('resetInventarioModal'))?.hide();
    } catch (error) {
        console.error('Error al restaurar el respaldo:', error);
        document.getElementById('ri-estado').textContent = `Se detuvo por un error (${error.code || error.message}). Vuelve a intentarlo con el mismo archivo.`;
        toast('No se pudo terminar de restaurar.', 'error');
    } finally {
        bloquear(false);
        document.getElementById('ri-confirmar').disabled = true;
    }
}

function agregarBoton() {
    const acciones = document.querySelector('#productos .pf-head-actions');
    if (!acciones || document.getElementById('btn-reset-inventario')) return;
    if (!puedeUsarlo()) return;
    acciones.insertAdjacentHTML('afterbegin', `
        <button type="button" class="btn btn-outline-danger btn-sm d-inline-flex align-items-center gap-1" id="btn-reset-inventario"
                title="Poner en 0 el stock de todos los productos (conteo de inventario)">
            <i class="bi bi-arrow-counterclockwise"></i><span>Inventario en 0</span>
        </button>`);
    let modalEl = null;
    document.getElementById('btn-reset-inventario').addEventListener('click', () => {
        modalEl = modalEl || crearModal();
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
}

// El rol se conoce cuando termina de verificarse la sesión
agregarBoton();
window.addEventListener('adminAuthReady', agregarBoton);
