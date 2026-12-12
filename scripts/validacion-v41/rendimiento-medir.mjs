#!/usr/bin/env node
/**
 * Arnés de rendimiento (CA-10 · RF-30 · Refs #175 #170): mide en este equipo,
 * sin prometer umbrales nuevos:
 *
 *   1. Duración de `pnpm build`, tamaño de `dist/` y chunks JS/CSS
 *      principales, con comprobación explícita de la ausencia del chunk mock
 *      en producción (CA-12, #208/#171).
 *   2. Tamaño del binario Rust `filigranas` con `cargo build --locked
 *      --release --manifest-path src-tauri/Cargo.toml` (solo binario de
 *      Cargo; nunca empaqueta `.app`/`.dmg` ni toca `/Applications`).
 *   3. Arranque frío y caliente del `dist/` real servido por HTTP local
 *      controlado, en **Chromium headless** (no `WKWebView` nativo):
 *      `DOMContentLoaded`, `load`, primer pintado, latencia de interacción,
 *      memoria de CDP (`Performance.getMetrics` + JS heap) y RSS del proceso.
 *   4. Consumo en reposo breve y verificación de que, al cerrar, no quedan
 *      procesos hijos huérfanos del arnés.
 *
 * Escribe la evidencia cruda en `docs/validacion-v41/rendimiento-resultado.json`.
 *
 * Uso:
 *   node scripts/validacion-v41/rendimiento-medir.mjs
 *   node scripts/validacion-v41/rendimiento-medir.mjs --solo-navegador
 *      (reutiliza `dist/` y el binario existentes; el JSON queda con
 *       `build`/`binario` a null y `fasesEjecutadas` lo declara)
 *
 * Sin dependencias nuevas: Chrome/Chromium del sistema + módulos estándar de
 * Node. No usa el perfil del usuario: perfil temporal propio. Opt-in: no se
 * ejecuta en CI ni en `pnpm build`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readFileSync, readSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(DIR, '../..');
const DIST = join(REPO, 'dist');
const MANIFEST = 'src-tauri/Cargo.toml';
const BINARIO = join(REPO, 'src-tauri/target/release/filigranas');
const SALIDA_JSON = join(REPO, 'docs/validacion-v41/rendimiento-resultado.json');
const SOLO_NAVEGADOR = process.argv.includes('--solo-navegador');

const CHROME_CANDIDATOS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

// Ventana de reposo: suficiente para muestrear RSS/CPU en inactividad breve.
const INACTIVIDAD_MS = 12000;
const MUESTRAS_INACTIVIDAD = 4;
// Repeticiones de interacción sintética (se informa la mediana).
const REPETICIONES_INTER = 12;

function log(msg) { process.stderr.write(`[rendimiento] ${msg}\n`); }
const duerme = ms => new Promise(r => setTimeout(r, ms));
const mediana = xs => {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b);
  const m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
};
const redondea = (x, d = 2) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

function sh(cmd, args, opciones = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opciones });
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/* --- evidencia ------------------------------------------------------- */

const evidencia = {
  protocolo: 1,
  generadoISO: new Date().toISOString(),
  arnes: 'scripts/validacion-v41/rendimiento-medir.mjs',
  etiquetaNavegador: 'Chromium headless por CDP sirviendo dist/ por HTTP local; no es WKWebView nativo ni la .app firmada',
  fasesEjecutadas: [],
  base: {},
  equipo: {},
  herramientas: {},
  build: null,
  binario: null,
  navegador: null,
  interaccion: null,
  inactividad: null,
  limpieza: null,
};

function guardar() {
  mkdirSync(dirname(SALIDA_JSON), { recursive: true });
  writeFileSync(SALIDA_JSON, JSON.stringify(evidencia, null, 2) + '\n');
}

/* --- entorno --------------------------------------------------------- */

function capturarEntorno() {
  const sha = sh('git', ['rev-parse', 'HEAD']).stdout.trim();
  const rama = sh('git', ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const sucio = sh('git', ['status', '--porcelain']).stdout.trim() !== '';
  const modelo = sh('sysctl', ['-n', 'hw.model']).stdout.trim();
  const chip = sh('sysctl', ['-n', 'machdep.cpu.brand_string']).stdout.trim();
  const ram = Number(sh('sysctl', ['-n', 'hw.memsize']).stdout.trim()) || null;
  const macos = `${sh('sw_vers', ['-productVersion']).stdout.trim()} (${sh('sw_vers', ['-buildVersion']).stdout.trim()})`;
  const chrome = CHROME_CANDIDATOS.find(existsSync);
  evidencia.base = { sha: sha || null, rama: rama || null, arbolLimpioAlArrancar: !sucio };
  evidencia.equipo = { modelo, chip, ramBytes: ram, macos };
  evidencia.herramientas = {
    node: process.version,
    pnpm: sh('pnpm', ['--version']).stdout.trim() || null,
    cargo: sh('cargo', ['--version']).stdout.trim() || null,
    rustc: sh('rustc', ['--version']).stdout.trim() || null,
    chrome: chrome ? sh(chrome, ['--version']).stdout.trim() : null,
  };
  return chrome;
}

/* --- fase 1: build y tamaños ----------------------------------------- */

function recorrerDist(dir) {
  let bytes = 0;
  let archivos = 0;
  const js = [];
  const css = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) {
      const sub = recorrerDist(ruta);
      bytes += sub.bytes;
      archivos += sub.archivos;
      js.push(...sub.js);
      css.push(...sub.css);
    } else if (e.isFile()) {
      const b = statSync(ruta).size;
      bytes += b;
      archivos += 1;
      if (e.name.endsWith('.js')) js.push({ ruta: ruta.slice(DIST.length + 1), bytes: b });
      if (e.name.endsWith('.css')) css.push({ ruta: ruta.slice(DIST.length + 1), bytes: b });
    }
  }
  return { bytes, archivos, js, css };
}

function medirBuild() {
  log('fase 1/6: pnpm build (tsc --noEmit && vite build) …');
  const t0 = Date.now();
  const r = spawnSync('pnpm', ['build'], { cwd: REPO, stdio: 'inherit' });
  const duracionMs = Date.now() - t0;
  if (r.status !== 0) throw new Error(`pnpm build falló (código ${r.status})`);
  if (!existsSync(DIST)) throw new Error('pnpm build terminó pero no existe dist/');

  const { bytes, archivos, js, css } = recorrerDist(DIST);
  // CA-12/#208: el núcleo simulado se queda fuera del build de producción.
  const mock = [...js, ...css]
    .filter(c => /^mocks?-[A-Za-z0-9_-]+\.(js|css)$/.test(c.ruta.split('/').pop() ?? ''));
  evidencia.build = {
    comando: 'pnpm build (tsc --noEmit && vite build)',
    duracionMs,
    distTotalBytes: bytes,
    distArchivos: archivos,
    chunksJs: js.sort((a, b) => b.bytes - a.bytes).slice(0, 12),
    chunksCss: css.sort((a, b) => b.bytes - a.bytes).slice(0, 12),
    chunkMock: { patron: '^mocks?-*.js|css', encontrados: mock, ausente: mock.length === 0 },
  };
  evidencia.fasesEjecutadas.push('build');
  guardar();
  log(`  build ${redondea(duracionMs / 1000, 1)} s · dist ${redondea(bytes / 1024, 0)} kB · mock ${mock.length === 0 ? 'ausente' : 'PRESENTE'}`);
}

/* --- fase 2: binario release de Cargo --------------------------------- */

function huellaSha256(ruta) {
  const fd = openSync(ruta, 'r');
  try {
    const hash = createHash('sha256');
    const trozo = Buffer.alloc(1 << 20);
    let leido;
    do {
      leido = readSync(fd, trozo, 0, trozo.length, null);
      if (leido > 0) hash.update(trozo.subarray(0, leido));
    } while (leido === trozo.length);
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function medirBinario() {
  log('fase 2/6: cargo build --locked --release …');
  const targetPreexistente = existsSync(join(REPO, 'src-tauri/target'));
  const t0 = Date.now();
  const r = spawnSync(
    'cargo',
    ['build', '--locked', '--release', '--manifest-path', MANIFEST],
    { cwd: REPO, stdio: 'inherit', timeout: 30 * 60 * 1000 },
  );
  const duracionMs = Date.now() - t0;
  if (r.status !== 0) throw new Error(`cargo build falló (código ${r.status ?? 'señal ' + r.signal})`);
  if (!existsSync(BINARIO)) throw new Error('cargo build terminó pero no hay binario release');

  const bytes = statSync(BINARIO).size;
  evidencia.binario = {
    comando: `cargo build --locked --release --manifest-path ${MANIFEST}`,
    targetPreexistente,
    duracionMs,
    ruta: 'src-tauri/target/release/filigranas',
    bytes,
    sha256: huellaSha256(BINARIO),
    nota: 'Compilación de Cargo sin empaquetar .app/.dmg. targetPreexistente=false significa compilación fría completa (dependencias incluidas); una recompilación incremental sería más corta. Higiene: ejecuta `cargo clean --manifest-path src-tauri/Cargo.toml` cuando la cifra ya esté registrada.',
  };
  evidencia.fasesEjecutadas.push('cargo');
  guardar();
  log(`  binario ${redondea(bytes / 1024 / 1024, 1)} MiB en ${redondea(duracionMs / 1000, 0)} s`);
}

/* --- HTTP local controlado -------------------------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function crearServidor() {
  return new Promise((ok, no) => {
    const servidor = createServer((pet, res) => {
      let ruta = new URL(pet.url ?? '/', 'http://127.0.0.1').pathname;
      if (ruta === '/') ruta = '/index.html';
      const fsRuta = resolve(DIST, '.' + ruta);
      if (fsRuta !== DIST && !fsRuta.startsWith(DIST + '/')) {
        res.writeHead(403).end();
        return;
      }
      if (!existsSync(fsRuta)) {
        res.writeHead(404).end('no encontrado');
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[extname(fsRuta).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'public, max-age=3600',
      });
      res.end(readFileSync(fsRuta));
    });
    servidor.on('error', no);
    servidor.listen(0, '127.0.0.1', () => ok(servidor));
  });
}

/* --- procesos: RSS/CPU de la instancia de Chrome ---------------------- */

function cpuSegs(t) {
  if (!t) return 0;
  let dias = 0;
  let resto = t;
  const guion = t.indexOf('-');
  if (guion > 0) {
    dias = parseInt(t.slice(0, guion), 10) || 0;
    resto = t.slice(guion + 1);
  }
  let seg = 0;
  for (const parte of resto.split(':')) seg = seg * 60 + (parseFloat(parte) || 0);
  return dias * 86400 + seg;
}

function psFilas() {
  const r = sh('ps', ['-axo', 'pid=,ppid=,rss=,time=,command=']);
  if (!r.ok) return [];
  const filas = [];
  for (const linea of r.stdout.split('\n')) {
    const m = linea.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (m) {
      filas.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        rssBytes: Number(m[3]) * 1024,
        cpuSeg: cpuSegs(m[4]),
        cmd: m[5],
      });
    }
  }
  return filas;
}

function instantaneo(perfil, pidPrincipal) {
  const filas = psFilas();
  const clan = new Set([pidPrincipal]);
  let crecer = true;
  while (crecer) {
    crecer = false;
    for (const f of filas) {
      if (clan.has(f.ppid) && !clan.has(f.pid)) {
        clan.add(f.pid);
        crecer = true;
      }
    }
  }
  const propias = filas.filter(f => clan.has(f.pid) || f.cmd.includes(perfil));
  const renderers = propias.filter(f => f.cmd.includes('--type=renderer'));
  return {
    filas: propias.map(f => ({ pid: f.pid, tipo: f.cmd.match(/--type=([\w-]+)/)?.[1] ?? 'browser', rssBytes: f.rssBytes })),
    instanciaRssBytes: propias.reduce((s, f) => s + f.rssBytes, 0),
    rendererRssBytes: renderers.reduce((s, f) => s + f.rssBytes, 0),
    instanciaCpuSeg: propias.reduce((s, f) => s + f.cpuSeg, 0),
    rendererCpuSeg: renderers.reduce((s, f) => s + f.cpuSeg, 0),
    pids: propias.map(f => f.pid),
  };
}

/* --- CDP --------------------------------------------------------------- */

function crearCdp(wsUrl) {
  return new Promise((ok, no) => {
    let cdpId = 0;
    const pend = new Map();
    const oyentes = [];
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      const cdp = (method, params = {}, sessionId) => new Promise((res, rej) => {
        const id = ++cdpId;
        pend.set(id, res);
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        setTimeout(() => {
          if (pend.has(id)) {
            pend.delete(id);
            rej(new Error(`timeout CDP ${method}`));
          }
        }, 60000);
      });
      const en = (method, sessionId, fn) => {
        oyentes.push({ method, sessionId, fn });
        return () => {
          const i = oyentes.findIndex(o => o.method === method && o.sessionId === sessionId && o.fn === fn);
          if (i >= 0) oyentes.splice(i, 1);
        };
      };
      ok({ ws, cdp, en });
    };
    ws.onerror = e => no(new Error('ws: ' + (e.message ?? 'error de conexión')));
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pend.has(m.id)) {
        pend.get(m.id)(m);
        pend.delete(m.id);
      } else if (m.method) {
        for (const o of oyentes) {
          if (o.method === m.method && o.sessionId === m.sessionId) o.fn(m.params ?? {});
        }
      }
    };
  });
}

const RECOLECTOR = `(() => {
  const nav = (performance.getEntriesByType('navigation') || [])[0] || null;
  const pinturas = performance.getEntriesByType('paint') || [];
  const fp = pinturas.find(p => p.name === 'first-paint');
  const fcp = pinturas.find(p => p.name === 'first-contentful-paint');
  const recursos = (performance.getEntriesByType('resource') || [])
    .slice().sort((a, b) => b.duration - a.duration).slice(0, 8)
    .map(r => ({ archivo: r.name.split('/').pop() || r.name, duracionMs: Math.round(r.duration * 100) / 100, transferBytes: r.transferSize }));
  return {
    domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd * 100) / 100 : null,
    loadMs: nav ? Math.round(nav.loadEventEnd * 100) / 100 : null,
    respuestaMs: nav ? Math.round(nav.responseEnd * 100) / 100 : null,
    transferBytes: nav ? nav.transferSize : null,
    firstPaintMs: fp ? Math.round(fp.startTime * 100) / 100 : null,
    fcpMs: fcp ? Math.round(fcp.startTime * 100) / 100 : null,
    heap: performance.memory ? { usadosBytes: performance.memory.usedJSHeapSize, totalBytes: performance.memory.totalJSHeapSize } : null,
    nodos: document.getElementsByTagName('*').length,
    titulo: document.title,
    mensajeProduccion: (document.getElementById('app') || {}).textContent || null,
    recursos,
  };
})()`;

const INSTALADOR_INTER = `(() => {
  window.__inter = { muestras: [] };
  window.addEventListener('pointerdown', () => {
    const t0 = performance.now();
    requestAnimationFrame(() => window.__inter.muestras.push(performance.now() - t0));
  }, { capture: true, passive: true });
  return 'instalado';
})()`;

const valorDe = r => r?.result?.result?.value ?? undefined;

function metricasCdp(metricas) {
  const flat = Object.fromEntries((metricas ?? []).map(m => [m.name, m.value]));
  return {
    documentos: flat.Documents,
    marcos: flat.Frames,
    nodos: flat.Nodes,
    oyentesEventosJs: flat.JSEventListeners,
    layouts: flat.LayoutCount,
    recalculosEstilo: flat.RecalcStyleCount,
    duracionLayoutMs: flat.LayoutDuration != null ? flat.LayoutDuration * 1000 : null,
    duracionRecalculoMs: flat.RecalcStyleDuration != null ? flat.RecalcStyleDuration * 1000 : null,
    duracionScriptMs: flat.ScriptDuration != null ? flat.ScriptDuration * 1000 : null,
    duracionTareasMs: flat.TaskDuration != null ? flat.TaskDuration * 1000 : null,
    jsHeapUsadosBytes: flat.JSHeapUsedSize,
    jsHeapTotalBytes: flat.JSHeapTotalSize,
  };
}

function esperarLoad({ cdp, en }, sessionId) {
  return new Promise((ok, no) => {
    const t = setTimeout(() => {
      fuera();
      no(new Error('timeout esperando Page.loadEventFired'));
    }, 30000);
    const fuera = en('Page.loadEventFired', sessionId, () => {
      clearTimeout(t);
      fuera();
      ok();
    });
  });
}

async function arrancarChrome(chrome, perfil) {
  const args = [
    '--headless=new',
    `--user-data-dir=${perfil}`,
    '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--window-size=1440,900',
    'about:blank',
  ];
  const proc = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const wsUrl = await new Promise((ok, no) => {
    let s = '';
    const t = setTimeout(() => no(new Error('Chrome sin DevTools')), 10000);
    proc.stderr.on('data', d => {
      s += d;
      const m = s.match(/DevTools listening on (ws:\S+)/);
      if (m) {
        clearTimeout(t);
        ok(m[1]);
      }
    });
    proc.on('exit', () => no(new Error('Chrome terminó antes de exponer DevTools')));
  });
  return { proc, wsUrl };
}

/* --- fases 3-6: navegador, interacción, inactividad, cierre ------------ */

async function medirNavegador(chrome) {
  log('fase 3/6: sirviendo dist/ por HTTP local + Chromium headless …');
  const servidor = await crearServidor();
  const puerto = servidor.address().port;
  const appUrl = `http://127.0.0.1:${puerto}/`;
  const perfil = mkdtempSync(join(tmpdir(), 'rendimiento-chrome-'));
  const { proc, wsUrl } = await arrancarChrome(chrome, perfil);
  const consola = [];
  let salioYa = false;
  const salio = new Promise(ok => proc.on('exit', () => { salioYa = true; ok(); }));

  try {
    const cdpApi = await crearCdp(wsUrl);
    const { cdp, en } = cdpApi;
    const ct = await cdp('Target.createTarget', { url: 'about:blank' });
    const sessionId = (await cdp('Target.attachToTarget', { targetId: ct.result.targetId, flatten: true })).result.sessionId;
    if (!sessionId) throw new Error('sin sessionId CDP');
    await cdp('Page.enable', {}, sessionId);
    await cdp('Runtime.enable', {}, sessionId);
    await cdp('Performance.enable', {}, sessionId);
    en('Runtime.consoleAPICalled', sessionId, p => {
      const texto = p.args?.map(a => a.value ?? a.description ?? '').join(' ');
      if (texto) consola.push(texto);
    });

    // Carga fría: perfil recién creado, caché HTTP y de código V8 vacías.
    const fria = esperarLoad(cdpApi, sessionId);
    await cdp('Page.navigate', { url: appUrl }, sessionId);
    await fria;
    await duerme(200);
    const frio = valorDe(await cdp('Runtime.evaluate', { expression: RECOLECTOR, returnByValue: true }, sessionId));
    if (!frio) throw new Error('sin métricas de la carga fría');
    const perfFrio = (await cdp('Performance.getMetrics', {}, sessionId)).result?.metrics ?? [];
    const rssFrio = instantaneo(perfil, proc.pid);

    // Cargas calientes: misma instancia, caché HTTP y de código V8 pobladas.
    const calientes = [];
    for (let i = 0; i < 3; i++) {
      const espera = esperarLoad(cdpApi, sessionId);
      await cdp('Page.navigate', { url: appUrl }, sessionId);
      await espera;
      await duerme(150);
      calientes.push(valorDe(await cdp('Runtime.evaluate', { expression: RECOLECTOR, returnByValue: true }, sessionId)));
    }
    const perfFinal = (await cdp('Performance.getMetrics', {}, sessionId)).result?.metrics ?? [];
    const rssCaliente = instantaneo(perfil, proc.pid);

    // Latencia de interacción: pointerdown sintético hasta el siguiente rAF.
    log('fase 4/6: latencia de interacción sintética …');
    valorDe(await cdp('Runtime.evaluate', { expression: INSTALADOR_INTER, returnByValue: true }, sessionId));
    for (let i = 0; i < REPETICIONES_INTER; i++) {
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 400, y: 300, button: 'left', clickCount: 1 }, sessionId);
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 400, y: 300, button: 'left', clickCount: 1 }, sessionId);
      await duerme(90);
    }
    await duerme(300);
    const latencias = valorDe(await cdp('Runtime.evaluate', { expression: 'window.__inter ? window.__inter.muestras : null', returnByValue: true }, sessionId)) ?? [];
    if (!latencias.length) throw new Error('sin muestras de interacción (rAF no respondió)');

    // Inactividad breve: CPU acumulada y RSS muestreados con la página quieta.
    log(`fase 5/6: reposo ${INACTIVIDAD_MS / 1000} s …`);
    const ini = instantaneo(perfil, proc.pid);
    const heapIni = (await cdp('Performance.getMetrics', {}, sessionId)).result?.metrics ?? [];
    const muestrasRss = [];
    for (let i = 0; i < MUESTRAS_INACTIVIDAD; i++) {
      await duerme(INACTIVIDAD_MS / MUESTRAS_INACTIVIDAD);
      const s = instantaneo(perfil, proc.pid);
      muestrasRss.push({ rendererRssBytes: s.rendererRssBytes, instanciaRssBytes: s.instanciaRssBytes });
    }
    const fin = instantaneo(perfil, proc.pid);
    const heapFin = (await cdp('Performance.getMetrics', {}, sessionId)).result?.metrics ?? [];
    const ventanaS = INACTIVIDAD_MS / 1000;

    evidencia.navegador = {
      etiqueta: 'Chromium headless (perfil temporal propio) · CDP · HTTP local de dist/ · NO WKWebView nativo',
      servidor: { raiz: 'dist/', puerto, cache: 'public, max-age=3600' },
      ventana: '1440x900 lógicos',
      frio: { ...frio, metricas: metricasCdp(perfFrio) },
      caliente: calientes,
      calienteMediana: {
        domContentLoadedMs: mediana(calientes.map(c => c?.domContentLoadedMs)),
        loadMs: mediana(calientes.map(c => c?.loadMs)),
        fcpMs: mediana(calientes.map(c => c?.fcpMs)),
        transferBytes: mediana(calientes.map(c => c?.transferBytes)),
      },
      metricasFinales: metricasCdp(perfFinal),
      consola: consola.slice(0, 6),
      rssFrio: { rendererBytes: rssFrio.rendererRssBytes, instanciaBytes: rssFrio.instanciaRssBytes },
      rssTrasCargas: { rendererBytes: rssCaliente.rendererRssBytes, instanciaBytes: rssCaliente.instanciaRssBytes },
    };
    evidencia.interaccion = {
      metodo: 'Input.dispatchMouseEvent (pointerdown sintético) → siguiente requestAnimationFrame',
      repeticiones: REPETICIONES_INTER,
      latenciasMs: latencias.map(x => redondea(x)),
      resumen: {
        min: redondea(Math.min(...latencias)),
        mediana: redondea(mediana(latencias)),
        max: redondea(Math.max(...latencias)),
      },
      nota: 'Entrada sintética sobre la página de producción servida (mensaje mínimo CA-12); no mide interacción con widgets del Desk.',
    };
    evidencia.inactividad = {
      ventanaS,
      muestrasRss,
      cpuInstanciaPorCiento: redondea(((fin.instanciaCpuSeg - ini.instanciaCpuSeg) / ventanaS) * 100),
      cpuRendererPorCiento: redondea(((fin.rendererCpuSeg - ini.rendererCpuSeg) / ventanaS) * 100),
      jsHeapUsadosInicialBytes: heapIni.find(m => m.name === 'JSHeapUsedSize')?.value ?? null,
      jsHeapUsadosFinalBytes: heapFin.find(m => m.name === 'JSHeapUsedSize')?.value ?? null,
      nota: 'Reposo breve con la página cargada y quieta; no sustituye actividad multi-hora (N/V).',
    };
    evidencia.fasesEjecutadas.push('navegador', 'interaccion', 'inactividad');
    guardar();

    // Cierre controlado + verificación de huérfanos.
    log('fase 6/6: cierre y verificación de procesos huérfanos …');
    let forzoCierre = false;
    try {
      await cdp('Browser.close');
    } catch {
      /* seguimos con señales */
    }
    await Promise.race([salio, duerme(5000)]);
    if (!salioYa) {
      proc.kill('SIGTERM');
      forzoCierre = true;
      await Promise.race([salio, duerme(3000)]);
    }
    if (!salioYa) {
      proc.kill('SIGKILL');
      forzoCierre = true;
      await Promise.race([salio, duerme(2000)]);
    }
    await duerme(500);

    let restantes = instantaneo(perfil, proc.pid);
    let forzados = 0;
    if (restantes.filas.length) {
      for (const f of restantes.filas) {
        try { process.kill(f.pid, 'SIGKILL'); forzados++; } catch { /* ya muerto */ }
      }
      await duerme(800);
      restantes = instantaneo(perfil, proc.pid);
    }
    rmSync(perfil, { recursive: true, force: true });
    await new Promise(ok => servidor.close(ok));

    evidencia.limpieza = {
      procesosInstanciaRestantes: restantes.filas.length,
      detalleRestantes: restantes.filas,
      procesosMatadosAFuerza: forzados,
      perfilTemporalEliminado: !existsSync(perfil),
      servidorCerrado: true,
      forzoCierre,
      metodo: 'Browser.close por CDP; verificación con ps de la descendencia del PID de Chrome y del perfil temporal; SIGKILL solo si algo sobrevive',
    };
    evidencia.fasesEjecutadas.push('limpieza');
    guardar();
    log(`  huérfanos restantes: ${restantes.filas.length} · perfil eliminado: ${!existsSync(perfil)}`);
  } finally {
    // red de seguridad: nunca dejar Chrome ni perfil vivos al fallar
    if (!salioYa) {
      try { proc.kill('SIGKILL'); } catch { /* ya muerto */ }
    }
    try { rmSync(perfil, { recursive: true, force: true }); } catch { /* nada */ }
    await new Promise(ok => servidor.close(ok));
  }
}

/* --- principal --------------------------------------------------------- */

async function main() {
  const chrome = capturarEntorno();
  if (!chrome) throw new Error('Chrome/Chromium no encontrado');
  if (SOLO_NAVEGADOR && !existsSync(DIST)) throw new Error('--solo-navegador necesita dist/ (ejecuta pnpm build antes)');
  log(`equipo: ${evidencia.equipo.chip} · ${evidencia.equipo.modelo} · ${(evidencia.equipo.ramBytes ?? 0) / 1024 ** 3} GB · macOS ${evidencia.equipo.macos}`);
  log(`base: ${evidencia.base.sha?.slice(0, 10) ?? 'desconocida'} en ${evidencia.base.rama ?? '?'}`);

  if (SOLO_NAVEGADOR) {
    log('--solo-navegador: se omiten build y cargo; el JSON declara build=null, binario=null');
  } else {
    medirBuild();
    medirBinario();
  }
  await medirNavegador(chrome);

  log('── resumen ───────────────────────────────');
  if (evidencia.build) {
    log(`build: ${redondea(evidencia.build.duracionMs / 1000, 1)} s · dist ${redondea(evidencia.build.distTotalBytes / 1024, 0)} kB · mock ${evidencia.build.chunkMock.ausente ? 'ausente' : 'PRESENTE'}`);
  }
  log(`binario: ${evidencia.binario ? `${redondea(evidencia.binario.bytes / 1024 / 1024, 1)} MiB (${redondea(evidencia.binario.duracionMs / 1000, 0)} s de cargo)` : 'omitido'}`);
  log(`frío: DCL ${evidencia.navegador.frio.domContentLoadedMs} ms · load ${evidencia.navegador.frio.loadMs} ms · FCP ${evidencia.navegador.frio.fcpMs} ms`);
  log(`caliente (mediana): DCL ${evidencia.navegador.calienteMediana.domContentLoadedMs} ms · load ${evidencia.navegador.calienteMediana.loadMs} ms`);
  log(`interacción: mediana ${evidencia.interaccion.resumen.mediana} ms (n=${evidencia.interaccion.latenciasMs.length})`);
  log(`RSS renderer: ${redondea(evidencia.navegador.rssTrasCargas.rendererBytes / 1024 / 1024, 1)} MiB · instancia ${redondea(evidencia.navegador.rssTrasCargas.instanciaBytes / 1024 / 1024, 1)} MiB`);
  log(`inactividad: CPU instancia ${evidencia.inactividad.cpuInstanciaPorCiento}% en ${evidencia.inactividad.ventanaS} s`);
  log(`limpieza: ${evidencia.limpieza.procesosInstanciaRestantes} procesos restantes · perfil ${evidencia.limpieza.perfilTemporalEliminado ? 'eliminado' : 'SIN ELIMINAR'}`);
  log(`evidencia: ${SALIDA_JSON.slice(REPO.length + 1)}`);
}

main().catch(err => {
  log(`ERROR: ${err.message ?? err}`);
  evidencia.error = String(err.message ?? err);
  guardar();
  process.exitCode = 1;
});
