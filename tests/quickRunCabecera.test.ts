import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { test } from 'node:test';
import { hasChromium, PHASE, REPORT, runHarness } from './quickRun.harness.ts';

// Cabecera completa de Desk con la app real y el núcleo simulado de desarrollo (index.html → src/main.ts → src/mock.ts),
// en iframes de varios anchos. Mide solapes, controles ocultos y la reserva del semáforo, y captura una composición.
const CASOS = [
  { id: 'w1440', w: 1440, h: 900 },
  { id: 'w1280', w: 1280, h: 800 },
  { id: 'w1100', w: 1100, h: 760 },
  { id: 'w960', w: 960, h: 720 },
  { id: 'pair1440', w: 1440, h: 900, panel: true },
  { id: 'pair1100', w: 1100, h: 760, panel: true },
];
const FRANJA = 64;

const html = `<!doctype html><html lang="es"><head><meta charset="utf-8" /><link rel="icon" href="data:," />
<style>body{margin:0;background:#888;font:11px sans-serif}.caso{position:relative;width:1100px;overflow:hidden;margin-bottom:6px}
.caso iframe{border:0;transform-origin:0 0;position:absolute;left:0;top:0}.caso b{position:absolute;right:4px;bottom:2px;color:#fff;background:#000a;padding:0 4px;z-index:2}</style></head>
<body><div id="casos"></div><script type="module">
const CASOS = ${JSON.stringify(CASOS)};
const FRANJA = ${FRANJA};
const t0All = performance.now();
const phase = (p, detail = '') => {
  const payload = JSON.stringify({ phase: p, ms: Math.round(performance.now() - t0All), detail: detail ? String(detail).slice(0, 300) : undefined });
  fetch('${PHASE}', { method: 'POST', body: payload, keepalive: true }).catch(() => { try { navigator.sendBeacon?.('${PHASE}', payload); } catch {} });
};
const report = async body => {
  const text = String(body ?? '');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch('${REPORT}', { method: 'POST', body: text, keepalive: true });
      if (res.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, attempt * 60));
  }
  try { return !!navigator.sendBeacon?.('${REPORT}', text); } catch { return false; }
};
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, m, t = 15000, diag = null) {
  const t0 = Date.now();
  while (Date.now() - t0 < t) {
    try { if (await fn()) return; } catch {}
    await wait(30);
  }
  const extra = diag ? ' [' + diag() + ']' : '';
  throw new Error('Timeout (' + t + 'ms): ' + m + extra);
}
window.addEventListener('error', e => phase('parent_error', e.error?.stack || e.message || 'window error'));
window.addEventListener('unhandledrejection', e => phase('parent_rejection', e.reason?.stack || String(e.reason)));
const cortan = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
function medir(win, caso) {
  const d = win.document, fallos = [];
  const top = d.querySelector('header.top');
  if (!top) return ['sin cabecera'];
  const tr = top.getBoundingClientRect();
  if (tr.height > 48.5) fallos.push('la cabecera supera la reserva de 48 pt: ' + tr.height);
  const lights = top.querySelector('.lights')?.getBoundingClientRect();
  // La norma del semáforo (48 pt, reserva de 78 px) es de macOS; en Windows y Linux no debe haber
  // una reserva falsa. detectPlatform() etiqueta Linux como 'other'. Cualquier otro valor es un fallo.
  const plataforma = d.documentElement.dataset.platform;
  const mac = plataforma === 'mac';
  if (mac) { if (!lights || Math.round(lights.width) !== 78) fallos.push('reserva de semáforo ' + lights?.width); }
  else if (plataforma === 'win' || plataforma === 'linux' || plataforma === 'other') { if (lights && Math.round(lights.width) !== 0) fallos.push('reserva de semáforo macOS falsa en ' + plataforma + ': ' + lights.width); }
  else fallos.push('plataforma desconocida ' + plataforma);
  // Zona del semáforo (norma 48 pt: margen 16, tres botones de 14 a 23 entre centros): ningún control encima.
  const semaforo = { left: 0, top: 0, right: 16 + 7 + 46 + 7 + 6, bottom: 48 };
  const visibles = [...d.querySelectorAll('header.top button, header.top .qr, .ws-head button')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden'; });
  const botones = visibles.filter(e => e.tagName === 'BUTTON');
  for (const b of botones) {
    const r = b.getBoundingClientRect();
    const name = (b.getAttribute('aria-label') || b.title || b.className).slice(0, 40);
    if (mac && cortan(r, semaforo)) fallos.push('control sobre el semáforo: ' + name);
    if (r.right > win.innerWidth + 0.5 || r.left < -0.5) fallos.push('fuera de la ventana: ' + name);
    const hit = d.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(b === hit || b.contains(hit))) fallos.push('oculto: ' + name + ' bajo ' + (hit?.className || hit?.tagName));
  }
  for (let i = 0; i < botones.length; i++) for (let j = i + 1; j < botones.length; j++) {
    const a = botones[i], b = botones[j];
    if (a.contains(b) || b.contains(a)) continue;
    if (cortan(a.getBoundingClientRect(), b.getBoundingClientRect())) fallos.push('solape: ' + (a.getAttribute('aria-label') || a.title) + ' / ' + (b.getAttribute('aria-label') || b.title));
  }
  const qr = top.querySelector('.qr');
  if (!qr) fallos.push('sin Quick Run');
  else { const q = qr.getBoundingClientRect(); if (q.top < tr.top - 0.5 || q.bottom > tr.bottom + 0.5) fallos.push('Quick Run sale de la cabecera'); }
  return fallos;
}
// Los iframes se añaden después del load del documento padre: si no, Page.loadEventFired espera
// a que cargue la primera app completa y la navegación del arnés puede agotar su tope (Windows CI).
const run = async () => {
  const out = {};
  phase('cabecera_run_start');
  try {
    for (let idx = 0; idx < CASOS.length; idx++) {
      const c = CASOS[idx];
      phase('case_' + c.id + '_start');
      const iframeErrors = [];
      const s = 1100 / c.w;
      const box = document.createElement('div'); box.className = 'caso'; box.style.height = Math.ceil(FRANJA * s) + 'px';
      const f = document.createElement('iframe'); f.width = c.w; f.height = c.h; f.style.transform = 'scale(' + s + ')';
      const hookIframeErrors = () => {
        try {
          const w = f.contentWindow;
          if (!w || w.__qrErrHooked) return;
          w.__qrErrHooked = true;
          w.addEventListener('error', ev => {
            const msg = ev.error?.stack || ev.message || 'iframe error';
            iframeErrors.push(msg);
            phase('case_' + c.id + '_iframe_error', msg);
          });
          w.addEventListener('unhandledrejection', ev => {
            const msg = ev.reason?.stack || String(ev.reason);
            iframeErrors.push(msg);
            phase('case_' + c.id + '_iframe_rejection', msg);
          });
        } catch {}
      };
      f.addEventListener('load', hookIframeErrors);
      f.src = '/index.html?caso=' + c.id;
      const tag = document.createElement('b'); tag.textContent = c.id + (c.panel ? ' · panel' : '');
      box.append(f, tag); document.getElementById('casos').append(box);
      // El primer iframe soporta la compilación fría on-demand de Vite bajo contención paralela (CI Windows).
      const mountTimeout = idx === 0 ? 45000 : 20000;
      const iframeDiag = () => {
        try {
          const d = f.contentDocument;
          return 'readyState=' + (d?.readyState ?? 'none')
            + ' header=' + !!d?.querySelector('header.top')
            + ' qr=' + !!d?.querySelector('header.top .qr')
            + (iframeErrors.length ? ' iframeErrors=' + JSON.stringify(iframeErrors.slice(0, 5)) : '');
        } catch (err) {
          return 'iframeDiagError=' + String(err);
        }
      };
      await until(() => { hookIframeErrors(); return !!f.contentDocument?.querySelector('header.top .qr'); }, c.id + ': Quick Run montado', mountTimeout, iframeDiag);
      phase('case_' + c.id + '_mounted');
      const win = f.contentWindow;
      // Un servicio iniciado por Quick Run para medir la cabecera con el proyecto en marcha.
      const dbg = win.__filigranasDebug;
      const project = dbg.state.activeProject;
      await win.__TAURI_INTERNALS__.invoke('service_save', { project, form: { id: null, name: 'web', command: 'pnpm dev', port: 5173 } });
      win.document.querySelector('.qr-run').dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await until(() => win.document.querySelector('.qr[data-estado=parado]'), c.id + ': servicio listado', 15000, iframeDiag);
      win.document.querySelector('.qr-run').dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      win.document.querySelector('.qr-run').click();
      await until(() => win.document.querySelector('.qr[data-estado=enMarcha] .qr-run.live'), c.id + ': en marcha', 15000, iframeDiag);
      if (c.panel) {
        win.document.querySelector('header.top [aria-label="Herramientas"]').click();
        await until(() => win.document.querySelector('.desk.pair, .desk.wide'), c.id + ': panel abierto', 15000, iframeDiag);
      }
      // Las transiciones de vista de openTool dejan la página sin objetivo de clic mientras duran:
      // se mide de nuevo hasta 3 s y se conserva la última medida.
      const t0 = Date.now();
      do { await wait(150); out[c.id] = medir(win, c); } while (out[c.id].length && Date.now() - t0 < 3000);
      phase('case_' + c.id + '_measured', out[c.id].length ? 'fallos=' + out[c.id].length : 'ok');
    }
    phase('cabecera_done');
    const malos = Object.entries(out).filter(([, v]) => v.length);
    await report(malos.length ? 'FAIL: ' + JSON.stringify(Object.fromEntries(malos)) : 'PASS ' + JSON.stringify(out));
  } catch (e) { await report('FAIL: ' + (e?.stack || e)); }
};
if (document.readyState === 'complete') setTimeout(run, 0);
else window.addEventListener('load', () => setTimeout(run, 0), { once: true });
</script></body></html>`;

test('cabecera completa de Desk con Quick Run: sin solapes, sin controles ocultos y reserva del semáforo intacta',
  { skip: !hasChromium(), timeout: 120_000 }, async () => {
    const { report, png } = await runHarness({ pages: { '/cabecera.html': html }, modules: {}, start: '/cabecera.html', capture: true, timeoutMs: 100_000 });
    if (png && process.env.QUICK_RUN_CAPTURA) {
      await mkdir('docs/validacion-v41/quick-run', { recursive: true });
      await writeFile('docs/validacion-v41/quick-run/cabecera.png', png);
    }
    assert.ok(report.startsWith('PASS'), report);
  });
