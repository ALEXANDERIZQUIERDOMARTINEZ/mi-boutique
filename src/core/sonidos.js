/**
 * Sonidos de la interfaz (venta registrada, eliminación, anulación, etc.).
 *
 * Los sonidos se generan con Web Audio API: no hay archivos de audio que
 * descargar. Se pueden silenciar desde el botón "Sonidos" del menú lateral;
 * la preferencia se guarda en localStorage.
 *
 * Uso: window.sonidos?.venta(), window.sonidos?.eliminar(), ...
 */
(function () {
    'use strict';

    var STORAGE_KEY = 'adminSonidos';
    var ctx = null;

    function activado() {
        return localStorage.getItem(STORAGE_KEY) !== '0';
    }

    function getCtx() {
        if (!ctx) {
            var AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            ctx = new AC();
        }
        if (ctx.state === 'suspended') ctx.resume();
        return ctx;
    }

    // Toca una nota con envolvente suave.
    function nota(ac, freq, inicio, duracion, opts) {
        opts = opts || {};
        var osc = ac.createOscillator();
        var gain = ac.createGain();
        var t0 = ac.currentTime + inicio;
        var vol = opts.vol != null ? opts.vol : 0.18;

        osc.type = opts.tipo || 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        if (opts.hasta) osc.frequency.exponentialRampToValueAtTime(opts.hasta, t0 + duracion);

        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duracion);

        osc.connect(gain).connect(ac.destination);
        osc.start(t0);
        osc.stop(t0 + duracion + 0.02);
    }

    function tocar(fn) {
        if (!activado()) return;
        try {
            var ac = getCtx();
            if (ac) fn(ac);
        } catch (e) {
            console.warn('No se pudo reproducir el sonido:', e);
        }
    }

    var sonidos = {
        // Venta registrada: "ka-ching" alegre (arpegio ascendente brillante).
        venta: function () {
            tocar(function (ac) {
                nota(ac, 1318.5, 0, 0.12, { tipo: 'triangle', vol: 0.16 }); // E6
                nota(ac, 1760, 0.07, 0.12, { tipo: 'triangle', vol: 0.16 }); // A6
                nota(ac, 2637, 0.14, 0.45, { tipo: 'sine', vol: 0.2 });      // E7
                nota(ac, 2093, 0.14, 0.45, { tipo: 'sine', vol: 0.08 });     // C7
            });
        },
        // Algo eliminado: barrido descendente corto.
        eliminar: function () {
            tocar(function (ac) {
                nota(ac, 520, 0, 0.22, { tipo: 'triangle', hasta: 140, vol: 0.2 });
                nota(ac, 260, 0.03, 0.2, { tipo: 'sine', hasta: 80, vol: 0.12 });
            });
        },
        // Quitar un producto del ticket: "pop" suave.
        quitar: function () {
            tocar(function (ac) {
                nota(ac, 700, 0, 0.09, { tipo: 'sine', hasta: 300, vol: 0.15 });
            });
        },
        // Venta anulada: dos notas descendentes.
        anular: function () {
            tocar(function (ac) {
                nota(ac, 659.3, 0, 0.16, { tipo: 'triangle', vol: 0.18 }); // E5
                nota(ac, 440, 0.13, 0.3, { tipo: 'triangle', vol: 0.18 }); // A4
            });
        },
        // Error: zumbido grave breve.
        error: function () {
            tocar(function (ac) {
                nota(ac, 180, 0, 0.13, { tipo: 'square', vol: 0.07 });
                nota(ac, 150, 0.15, 0.2, { tipo: 'square', vol: 0.07 });
            });
        },
        activado: activado,
        setActivado: function (on) {
            localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
            actualizarBoton();
            if (on) sonidos.quitar();
        }
    };

    window.sonidos = sonidos;

    // --- Botón de activar/silenciar en el menú lateral y la barra móvil ---
    function actualizarBoton() {
        var on = activado();
        var icon = document.getElementById('soundIcon');
        var sw = document.getElementById('soundSwitch');
        var mob = document.getElementById('soundIconMobile');
        if (icon) icon.className = on ? 'bi bi-volume-up' : 'bi bi-volume-mute';
        if (mob) mob.className = on ? 'bi bi-volume-up' : 'bi bi-volume-mute';
        if (sw) sw.classList.toggle('active', on);
    }

    function init() {
        actualizarBoton();
        ['soundToggle', 'soundToggleMobile'].forEach(function (id) {
            var btn = document.getElementById(id);
            if (btn) btn.addEventListener('click', function () { sonidos.setActivado(!activado()); });
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
