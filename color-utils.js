/**
 * color-utils.js - Nombre de color → color visual (bolitas / swatches)
 *
 * Lo usan la tienda Boutique (app.js), la tienda mayorista (mayor.js) y
 * encargos (encargo.js), para que todas reconozcan los mismos colores.
 *
 * Reconoce el nombre aunque venga:
 *  - en MAYÚSCULAS, con o sin tildes, con espacios de más;
 *  - en femenino o plural ("NEGRA", "PLATEADA", "ROJAS");
 *  - con errores comunes ("ANINAL PRINT", "AMARILLO PASTEO", "BEIG");
 *  - como combinación ("BLANCO CON CAFÉ", "BLANCO/ NEGRO", "BLANCO Y AZUL")
 *    → bolita partida en dos;
 *  - con un tono ("VERDE CLARO", "ROSA PASTEL", "AZUL OSCURO") aunque esa
 *    combinación exacta no esté en la lista: se aclara/oscurece el color base.
 */

// ── Diccionario (claves SIN tildes, en minúscula) ───────────────────────
const COLOR_MAP = {
    // Negros, blancos y grises
    'negro': '#1C1C1C', 'negro azabache': '#0E0E0E', 'azabache': '#0E0E0E', 'carbon': '#2B2B2B', 'grafito': '#3A3A3C',
    'blanco': '#FFFFFF', 'blanco hueso': '#F4EFE3', 'hueso': '#F4EFE3', 'blanco perla': '#F2EEE6', 'perla': '#EDE8DF',
    'blanco optico': '#FFFFFF', 'off white': '#F6F3EC', 'nieve': '#FBFBFB',
    'blanco 50%': '#F5F5F5', 'blanco50%': '#F5F5F5', 'negro%': '#424242', 'negro %': '#424242',
    'gris': '#9E9E9E', 'gris claro': '#D6D6D6', 'gris oscuro': '#4A4A4A', 'gris medio': '#8C8C8C',
    'gris perla': '#C9C7C2', 'gris raton': '#7D7A75', 'raton': '#7D7A75', 'plomo': '#6E7073', 'humo': '#A8A9AD',
    'jaspe': '#B4B4B4', 'gris jaspe': '#B4B4B4', 'gris melange': '#B4B4B4', 'melange': '#B4B4B4', 'acero': '#71797E',

    // Beiges, cremas, tierras
    'beige': '#E3D5C1', 'crema': '#F6EBD3', 'marfil': '#F3EAD3', 'vainilla': '#F3E5AB', 'mantequilla': '#F8E8A6',
    'arena': '#D8C3A0', 'avena': '#DCCDB2', 'nude': '#E3BC9A', 'piel': '#E5BFA0', 'champagne': '#EBD9B4', 'champana': '#EBD9B4',
    'camel': '#C19A6B', 'caqui': '#B8A37A', 'kaki': '#B8A37A', 'khaki': '#B8A37A', 'taupe': '#8B7D6B', 'topo': '#8B7D6B',
    'cafe': '#6D4C41', 'cafe claro': '#A1826A', 'cafe oscuro': '#4A3128', 'cafe medio': '#7B5A48', 'marron': '#6D4C41',
    'chocolate': '#4E2E1E', 'moka': '#6F4E37', 'mocca': '#6F4E37', 'capuchino': '#A57C5B', 'cappuccino': '#A57C5B',
    'canela': '#A0623A', 'tabaco': '#7A5230', 'miel': '#C98E2B', 'caramelo': '#B5763A', 'cognac': '#9A4E23', 'coñac': '#9A4E23',
    'tierra': '#8A5A3C', 'terracota': '#C35B3C', 'ladrillo': '#A54A35', 'oxido': '#A0522D', 'ocre': '#C8932B', 'cobrizo': '#B5653A',

    // Rojos y vinos
    'rojo': '#D32F2F', 'rojo claro': '#EF5350', 'rojo oscuro': '#A31515', 'rojo quemado': '#8E2A1F', 'rojo carmin': '#B0102A',
    'carmin': '#B0102A', 'escarlata': '#E0242E', 'cereza': '#B5172F', 'rubi': '#9B111E',
    'vino': '#722F37', 'vino tinto': '#722F37', 'tinto': '#722F37', 'burdeos': '#6D1A2A', 'borgona': '#6D1A2A',
    'bordo': '#7A1F35', 'marsala': '#955251', 'granate': '#7B1E2B', 'ciruela': '#6B2D4F', 'uva': '#5B2A5E', 'berenjena': '#4B2A42',

    // Rosados
    'rosa': '#F48FB1', 'rosado': '#F8BBD0', 'rosa claro': '#F9C6D7', 'rosa bebe': '#F7CAD6', 'rosa pastel': '#F6C9D4',
    'rosa fuerte': '#E0457B', 'rosa chicle': '#FF8DC7', 'chicle': '#FF8DC7', 'rosa viejo': '#C08081', 'rosa palo': '#E3B7B5',
    'palo rosa': '#E3B7B5', 'palo de rosa': '#E3B7B5', 'oro rosa': '#D7A49A', 'rose gold': '#D7A49A', 'blush': '#F0C4C0',
    'fucsia': '#D6247F', 'fuxia': '#D6247F', 'magenta': '#CC1F8A', 'frambuesa': '#C2185B', 'chicle neon': '#FF4FB0',
    'coral': '#FF7466', 'salmon': '#F7907C', 'durazno': '#FFB896', 'melocoton': '#FFB896', 'damasco': '#FBA882', 'guayaba': '#F07F86',

    // Naranjas y amarillos
    'naranja': '#F57C00', 'naranja claro': '#FFAD5C', 'mandarina': '#FF8A3D', 'zanahoria': '#ED6B21', 'calabaza': '#E07B2A',
    'amarillo': '#FBD12E', 'amarillo pastel': '#FBE7A1', 'amarillo claro': '#FFF0A0', 'amarillo bebe': '#FCEFA8',
    'amarillo neon': '#E8F82F', 'limon': '#F3EA5D', 'canario': '#FFE135', 'mostaza': '#D9A21B', 'dorado': '#D4AF37',
    'oro': '#D4AF37', 'oro viejo': '#B8963E', 'bronce': '#B08D57', 'cobre': '#B87333',

    // Verdes
    'verde': '#2E9D4E', 'verde claro': '#8FD19E', 'verde oscuro': '#1E5B35', 'verde esmeralda': '#0B8A5F', 'esmeralda': '#0B8A5F',
    'verde militar': '#4B5320', 'militar': '#4B5320', 'verde oliva': '#6B7A3A', 'oliva': '#6B7A3A', 'verde musgo': '#5B6B32',
    'musgo': '#5B6B32', 'verde botella': '#0F4D32', 'botella': '#0F4D32', 'verde manzana': '#8BC34A', 'manzana': '#8BC34A',
    'verde limon': '#B5D334', 'lima': '#C6DC3A', 'verde menta': '#A8E0C8', 'menta': '#A8E0C8', 'pistacho': '#B6CF8A',
    'verde agua': '#9EDBCB', 'jade': '#00A86B', 'salvia': '#A3B18A', 'verde salvia': '#A3B18A', 'verde neon': '#39FF14',
    'verde pastel': '#BDE5C4', 'verde bandera': '#118C3A',

    // Azules
    'azul': '#1E63C6', 'azul claro': '#8CBDEB', 'azul oscuro': '#14306B', 'azul medio': '#2F74C9', 'azul rey': '#1C3FD1',
    'azul marino': '#132B57', 'marino': '#132B57', 'navy': '#132B57', 'azul bebe': '#A9D3F2', 'azul cielo': '#79C2EE',
    'cielo': '#79C2EE', 'celeste': '#86CDF0', 'azul pastel': '#B9D9F2', 'azul petroleo': '#1F5868', 'petroleo': '#1F5868',
    'azul turquesa': '#1BB3C2', 'turquesa': '#1BB3C2', 'aguamarina': '#5FD3C8', 'aqua': '#5FD3C8', 'cyan': '#00BCD4',
    'azul electrico': '#1F4BFF', 'electrico': '#1F4BFF', 'azul klein': '#1F3FB8', 'indigo': '#3B3F9E', 'azul acero': '#4682B4',
    'denim': '#4A6A8F', 'jean': '#4A6A8F', 'mezclilla': '#4A6A8F', 'azul jean': '#4A6A8F', 'vintage': '#8FA6BF',
    'jean claro': '#8FA6BF', 'jean oscuro': '#2E4560', 'azul hielo': '#D6EAF5', 'hielo': '#D6EAF5',

    // Morados
    'morado': '#7B2CA3', 'morado claro': '#B783D1', 'morado oscuro': '#4E1A6B', 'violeta': '#7E57C2', 'purpura': '#6A1B9A',
    'lila': '#CDA7E3', 'lavanda': '#B9A6DE', 'malva': '#B784A7', 'orquidea': '#C979C0', 'lila pastel': '#DCC6EC',

    // Metálicos
    'plata': '#C0C0C0', 'plateado': '#C0C0C0', 'metalizado': '#B9B9B9', 'tornasol': '#B8A9D9',

    // Sin color definido (estampados se pintan aparte)
    'unico': '#9E9E9E', 'multicolor': null, 'estampado': null, 'floral': null, 'rayas': null, 'puntos': null,
};

const MULTICOLOR = 'conic-gradient(#E53935 0 60deg, #FBD12E 0 120deg, #2E9D4E 0 180deg, #1E63C6 0 240deg, #7B2CA3 0 300deg, #F48FB1 0)';
const ESTAMPADOS = {
    'animal print': 'radial-gradient(circle at 25% 35%, #3B2A1A 0 14%, transparent 15%), radial-gradient(circle at 70% 30%, #3B2A1A 0 11%, transparent 12%), radial-gradient(circle at 55% 75%, #3B2A1A 0 13%, transparent 14%), linear-gradient(135deg, #D9B27C, #C08A4E)',
    'leopardo': null, 'tigre': null, 'cebra': 'repeating-linear-gradient(45deg, #FFFFFF 0 5px, #1C1C1C 5px 10px)',
    'vaca': 'radial-gradient(circle at 30% 35%, #1C1C1C 0 18%, transparent 19%), radial-gradient(circle at 72% 70%, #1C1C1C 0 15%, transparent 16%), #FFFFFF',
    'estampado': MULTICOLOR, 'multicolor': MULTICOLOR, 'floral': MULTICOLOR, 'flores': MULTICOLOR, 'tie dye': MULTICOLOR,
    'rayas': 'repeating-linear-gradient(90deg, #FFFFFF 0 4px, #1C1C1C 4px 8px)',
    'puntos': 'radial-gradient(circle, #1C1C1C 0 22%, transparent 24%) 0 0 / 8px 8px, #FFFFFF',
    'cuadros': 'repeating-linear-gradient(0deg, rgba(0,0,0,.35) 0 4px, transparent 4px 8px), repeating-linear-gradient(90deg, #C62828 0 4px, #FFFFFF 4px 8px)',
    'camuflado': 'radial-gradient(circle at 30% 30%, #3E4A2A 0 20%, transparent 21%), radial-gradient(circle at 70% 65%, #6B5B3A 0 22%, transparent 23%), #6B7A3A',
};
ESTAMPADOS['leopardo'] = ESTAMPADOS['animal print'];
ESTAMPADOS['tigre'] = 'repeating-linear-gradient(60deg, #E08A2E 0 5px, #1C1C1C 5px 8px)';

// Errores de escritura que se ven en los productos
const CORRECCIONES = {
    'aninal': 'animal', 'animall': 'animal', 'pasteo': 'pastel', 'pastell': 'pastel', 'beig': 'beige', 'bage': 'beige',
    'marino': 'marino', 'fuxia': 'fucsia', 'fusia': 'fucsia', 'fuccia': 'fucsia', 'vinotinto': 'vino tinto',
    'blaco': 'blanco', 'balnco': 'blanco', 'negor': 'negro', 'amarilo': 'amarillo', 'turqueza': 'turquesa',
    'lineas': 'lineas', 'grs': 'gris', 'kaky': 'kaki', 'beb': 'bebe',
};

// Tonos: si "verde pastel" no está en la lista, se aclara el verde.
const MODIFICADORES = {
    'claro': 0.40, 'clara': 0.40, 'pastel': 0.60, 'bebe': 0.62, 'palido': 0.55, 'suave': 0.40, 'hielo': 0.75,
    'medio': 0.10, 'media': 0.10,
    'oscuro': -0.40, 'oscura': -0.40, 'profundo': -0.45, 'intenso': -0.15, 'fuerte': -0.15, 'quemado': -0.35,
    'neon': 0, 'brillante': 0, 'mate': 0,
};

// ── Normalización ───────────────────────────────────────────────────────
function normalizar(nombre) {
    let s = String(nombre || '')
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')   // sin tildes
        .replace(/[._\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    s = s.split(' ').map(p => CORRECCIONES[p] || p).join(' ');
    return s;
}

// "negra" → "negro", "plateada" → "plateado", "rojas" → "rojo"
function variantesGenero(palabras) {
    const opciones = new Set([palabras]);
    const masculino = palabras.split(' ').map(p => {
        if (p.length > 3 && p.endsWith('as')) return p.slice(0, -2) + 'o';
        if (p.length > 3 && p.endsWith('os')) return p.slice(0, -1);
        if (p.length > 3 && p.endsWith('a') && !COLOR_MAP.hasOwnProperty(p)) return p.slice(0, -1) + 'o';
        return p;
    }).join(' ');
    opciones.add(masculino);
    return [...opciones];
}

function buscarExacto(s) {
    for (const v of variantesGenero(s)) {
        if (ESTAMPADOS[v]) return ESTAMPADOS[v];
        if (COLOR_MAP[v]) return COLOR_MAP[v];
    }
    return null;
}

// Aclara (factor > 0, hacia blanco) u oscurece (factor < 0, hacia negro)
function ajustarTono(hex, factor) {
    if (!/^#[0-9a-f]{6}$/i.test(hex) || !factor) return hex;
    const n = parseInt(hex.slice(1), 16);
    const canal = (c) => Math.round(factor > 0 ? c + (255 - c) * factor : c * (1 + factor));
    const r = canal((n >> 16) & 255), g = canal((n >> 8) & 255), b = canal(n & 255);
    return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}

// Un solo color (sin "con"/"y"/"/")
function reconocerSimple(s) {
    if (!s) return null;
    const exacto = buscarExacto(s);
    if (exacto) return exacto;

    const palabras = s.split(' ');
    // Color base + tono: "verde pastel", "gris clarito"
    const mods = palabras.filter(p => MODIFICADORES.hasOwnProperty(p) || MODIFICADORES.hasOwnProperty(p.replace(/it[oa]$/, '')));
    const resto = palabras.filter(p => !mods.includes(p)).join(' ');
    if (mods.length && resto) {
        const base = buscarExacto(resto);
        if (base && base.startsWith('#')) {
            const factor = mods.reduce((f, m) => f + (MODIFICADORES[m] ?? MODIFICADORES[m.replace(/it[oa]$/, '')] ?? 0), 0);
            return ajustarTono(base, Math.max(-0.7, Math.min(0.8, factor)));
        }
    }

    // La frase más larga conocida dentro del nombre ("blusa rosa viejo" → "rosa viejo")
    for (let largo = palabras.length - 1; largo >= 1; largo--) {
        for (let i = 0; i + largo <= palabras.length; i++) {
            const trozo = buscarExacto(palabras.slice(i, i + largo).join(' '));
            if (trozo) return trozo;
        }
    }
    return null;
}

/**
 * Reconoce un nombre de color. Devuelve un valor CSS para `background`
 * (un hex, o un degradado para combinaciones y estampados), o null si no
 * lo reconoce.
 */
export function reconocerColor(nombre) {
    const s = normalizar(nombre);
    if (!s) return null;

    const directo = reconocerSimple(s);
    // Combinaciones: "blanco con cafe", "blanco/negro", "blanco y azul", "rosa, amarillo"
    const partes = s.split(/\s*(?:\/|,|\+|&|\bcon\b|\by\b)\s*/).map(p => p.trim()).filter(Boolean);
    if (partes.length >= 2) {
        const colores = partes.map(reconocerSimple);
        if (colores.every(Boolean)) {
            if (colores.length === 2 && colores.every(c => c.startsWith('#')) && /linea|raya/.test(s)) {
                return `repeating-linear-gradient(45deg, ${colores[0]} 0 5px, ${colores[1]} 5px 10px)`;
            }
            // Estampado + color, o 3+ colores: usar el primero (o multicolor)
            if (colores.some(c => !c.startsWith('#'))) return colores.find(c => !c.startsWith('#'));
            if (colores.length > 2) return MULTICOLOR;
            return `linear-gradient(135deg, ${colores[0]} 0 50%, ${colores[1]} 50% 100%)`;
        }
        // "blanco con lineas beige": rayas del segundo color sobre el primero
        if (colores[0] && colores[0].startsWith('#')) {
            const segundo = colores.slice(1).find(Boolean);
            if (segundo && segundo.startsWith('#') && /linea|raya/.test(s)) {
                return `repeating-linear-gradient(45deg, ${colores[0]} 0 5px, ${segundo} 5px 10px)`;
            }
            if (segundo) return `linear-gradient(135deg, ${colores[0]} 0 50%, ${segundo} 50% 100%)`;
            return colores[0];
        }
    }
    return directo;
}

/** Convierte un nombre de color a valor CSS (hex o degradado). Gris si no lo reconoce. */
export function getColorHex(colorName) {
    return reconocerColor(colorName) || '#9E9E9E';
}

/** Texto a mostrar para un color: sin importar cómo esté escrito
 *  ('unico', 'Unico', 'único', vacío...) siempre se muestra "Único". */
export function formatColorLabel(color) {
    const n = (color || '').toLowerCase().trim();
    return (n === '' || n === 'unico' || n === 'único') ? 'Único' : color;
}

/** Imagen "frente" de una variante de color (o la primera). */
export function getColorFrenteImg(vc) {
    const imgs = vc?.imagenes || [];
    if (!imgs.length) return '';
    const sorted = [...imgs].sort((a, b) => (a.orden || 0) - (b.orden || 0));
    return (sorted.find(i => i.angulo === 'frente') || sorted[0])?.url || '';
}

/**
 * Estilo CSS para una bolita de color. Prioridad:
 *  1. El color que el admin eligió a mano para esa variante (vc.hex).
 *  2. El color reconocido por el NOMBRE ("VINO TINTO" → vino tinto).
 *  3. Si el nombre no se reconoce: recorte circular de la foto del color.
 *  4. Gris.
 * Antes la foto iba primero, y el recorte casi siempre caía en el fondo o
 * la piel de la modelo: ninguna bolita parecía su color.
 */
export function getColorSwatchStyle(vc, nombre = vc?.nombre) {
    if (vc?.hex) return `background:${vc.hex};`;
    const reconocido = reconocerColor(nombre);
    if (reconocido) return `background:${reconocido};`;
    const img = getColorFrenteImg(vc);
    if (img) {
        const dp = vc.dotPosition || { x: 50, y: 15 };
        return `background-image:url('${img}');background-size:400%;background-position:${dp.x}% ${dp.y}%;`;
    }
    return 'background:#ccc;';
}
