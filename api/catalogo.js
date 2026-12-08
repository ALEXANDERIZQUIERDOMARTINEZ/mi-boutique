/**
 * api/catalogo.js — Función serverless de Vercel
 *
 * Devuelve el catálogo público (productos + categorías) desde la caché del
 * CDN de Vercel, para que la tienda (app.js) NO lea toda la colección de
 * productos de Firestore en cada visita. Antes cada cliente que abría la
 * tienda costaba una lectura por producto (con 200 prendas, 250 visitas ya
 * eran las 50.000 lecturas diarias del plan gratuito y la caja dejaba de
 * poder registrar ventas). Ahora Firestore se lee como mucho una vez cada
 * pocos minutos, sin importar cuántas personas entren.
 *
 * Usa la API REST de Firestore con la clave web pública: productos y
 * categorías tienen lectura pública en firestore.rules, así que no hace falta
 * cuenta de servicio ni dependencias npm.
 *
 * El stock que llega de aquí puede tener unos minutos de atraso; app.js lo
 * vuelve a leer de Firestore (solo las prendas del carrito) antes de pagar.
 */

const PROJECT_ID = 'mishell-boutique-admin';
const WEB_API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyBB55I4aWpH5hOtqK6FdNzZCuYCRm1siiI';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

// Segundos que el CDN sirve la misma copia. Mientras se renueva en segundo
// plano sigue entregando la anterior (stale-while-revalidate).
const CACHE_SEGUNDOS = 600;

// Convierte un valor del formato REST de Firestore a JSON normal. Las fechas
// van como { __ts: milisegundos } y app.js las vuelve a convertir.
function valor(v) {
    if (!v) return null;
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('stringValue' in v) return v.stringValue;
    if ('timestampValue' in v) return { __ts: Date.parse(v.timestampValue) };
    if ('referenceValue' in v) return v.referenceValue;
    if ('geoPointValue' in v) return v.geoPointValue;
    if ('bytesValue' in v) return v.bytesValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(valor);
    if ('mapValue' in v) return campos(v.mapValue.fields);
    return null;
}

function campos(fields) {
    const out = {};
    for (const k in (fields || {})) out[k] = valor(fields[k]);
    return out;
}

async function listar(coleccion) {
    const docs = [];
    let pageToken = '';
    do {
        const url = `${BASE}/${coleccion}?pageSize=300&key=${WEB_API_KEY}` + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
        const resp = await fetch(url);
        const data = await resp.json();
        if (!resp.ok) {
            const err = new Error(data?.error?.message || `HTTP ${resp.status}`);
            err.status = resp.status;
            throw err;
        }
        (data.documents || []).forEach(d => {
            docs.push({ ...campos(d.fields), id: d.name.split('/').pop() });
        });
        pageToken = data.nextPageToken || '';
    } while (pageToken);
    return docs;
}

module.exports = async function handler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'Método no permitido' });
    }
    try {
        const [productos, categorias] = await Promise.all([listar('productos'), listar('categorias')]);
        res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${CACHE_SEGUNDOS}, stale-while-revalidate=86400`);
        return res.status(200).json({ generado: Date.now(), productos, categorias });
    } catch (e) {
        // Sin caché: que el CDN no guarde el error y la tienda use Firestore directo.
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({ error: e.message });
    }
};
