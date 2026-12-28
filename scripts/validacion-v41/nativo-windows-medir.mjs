#!/usr/bin/env node
/**
 * Validación nativa en Windows (CA-10 · RF-30 · criterios de finalización v4.1).
 *
 * Mide la aplicación real (binario de release + WebView2), no Chromium headless:
 *
 *   1. Arranque: primer arranque y N arranques en caliente. Si el perfil aislado
 *      ya existía justo antes (`perfilNuevo: false`), el primero no es en frío: para
 *      medirlo hacen falta un perfil vacío y `--cierres-tempranos 0`.
 *      Cronometra desde `spawn` hasta que `.desk` existe en el DOM del WebView2,
 *      y registra FCP/LCP del propio WebView2.
 *   2. Reposo: RAM (working set privado y total) y CPU del árbol de procesos
 *      completo (filigranas.exe + WebView2 + hijos) durante `--reposo` segundos.
 *   3. Interacción: intervalos de frame (rAF) y tareas largas al alternar
 *      herramientas, abrir la paleta y abrir y desplazar un diff de 20.000 líneas
 *      en Larry › Cambios sobre un repositorio Git temporal.
 *   4. Terminal: abre la terminal integrada (PTY real) y comprueba que su shell
 *      cuelga del árbol de la app.
 *   5. Cierre: WM_CLOSE (sin forzar) y comprobación de 0 procesos huérfanos
 *      (cada PID del árbol, por PID y fecha de creación). Antes de cada
 *      arranque se espera a que el puerto CDP quede libre.
 *   0. Cierre temprano (#301): `--cierres-tempranos N` (2 por defecto) cierra
 *      con WM_CLOSE a los 4 s del arranque, con los sondeos aún en curso.
 *   6. `--soak-min N`: además, N minutos de reloj con interacción ligera periódica
 *      y una muestra de RAM/CPU por minuto, con fecha, en un JSONL por pasada.
 *   7. Recorridos funcionales en la ventana nativa: Quick Run (RF-15: propuesta,
 *      guardar, iniciar, puerto que responde, detener), Contenedores con el
 *      Docker del sistema (RF-21), Ajustes › Datos (RF-28: crear copia,
 *      restaurar y comprobar el estado restaurado tras reiniciar; exportar,
 *      importar tras otro reinicio y cancelar desde la vista) y capturas
 *      del WebView2 nativo para comparar con el mockup (UX-31 · CA-05).
 *      La RAM se reparte por categoría: filigranas (proceso propio), webview2,
 *      proveedores (CLI de agentes y sus hijos) y otros.
 *
 * Los clics esperan a que terminen las transiciones finitas (las hojas se abren
 * en 320 ms) y los que cambian de vista se comprueban por su efecto.
 *
 * Seguridad del perfil (`nativo-windows-guardas.mjs`): exige un identificador
 * distinto del de producción que contenga «validacion» y que el binario se haya
 * compilado con él. Antes de cada arranque comprueba en la base del perfil aislado
 * y en la copia preparada para restaurar, si la hay, que la actualización
 * automática de CLI no está activada (#305), y antes de
 * cualquier IPC, que la carpeta de datos de WebView2 cuelga de ese perfil. No lee
 * ni toca el perfil del usuario, no instala nada y no borra nada: el perfil
 * aislado y el repositorio temporal se quedan para inspección (los borra el usuario).
 *
 * `--trabajo` debe ser una carpeta nueva fuera de %USERPROFILE% (incluido
 * %TEMP%): las capturas muestran rutas del repositorio de prueba y no se anonimizan.
 *
 * Uso (Node 26, Windows):
 *   node scripts/validacion-v41/nativo-windows-medir.mjs \
 *     --exe src-tauri/target/release/filigranas.exe \
 *     --identificador com.filigranas.ide.validacion \
 *     --trabajo <carpeta nueva fuera del perfil de usuario> [--arranques 5] [--reposo 60] [--soak-min 0]
 *     [--salida docs/validacion-v41/nativo-windows-resultado.json]
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, totalmem, release, version as osVersion } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { MARCAR_VISTA, VISTA_MARCADA, exigirBinarioAislado, exigirPuertoPropio, exigirSinActualizacionDeCli, exigirTrabajoNuevo, exigirWebviewAislado, leerContadores, procesos, ps } from './nativo-windows-guardas.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const EXE = resolve(arg('exe', 'src-tauri/target/release/filigranas.exe'));
const ID = arg('identificador', 'com.filigranas.ide.validacion');
const TRABAJO = resolve(arg('trabajo', ''));
const ARRANQUES = Number(arg('arranques', '5'));
const REPOSO_S = Number(arg('reposo', '60'));
const SOAK_MIN = Number(arg('soak-min', '0'));
const SALIDA = resolve(arg('salida', 'docs/validacion-v41/nativo-windows-resultado.json'));
const PUERTO = Number(arg('puerto', '9339'));
const CIERRES_TEMPRANOS = Number(arg('cierres-tempranos', '2'));

exigirBinarioAislado(EXE, ID);
exigirTrabajoNuevo(arg('trabajo') && TRABAJO);
exigirSinActualizacionDeCli(ID);
mkdirSync(TRABAJO, { recursive: true });

// Mientras dura la batería, un PowerShell hijo pide al sistema que no se suspenda (SetThreadExecutionState
// con ES_CONTINUOUS | ES_SYSTEM_REQUIRED): no cambia la configuración de energía y deja de valer al
// terminar ese proceso. No impide la suspensión al cerrar la tapa. Una pasada se rompió por suspenderse.
const despierto = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `Add-Type -Name E -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; if ([W.E]::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }; [Console]::Out.WriteLine('despierto'); Start-Sleep -Seconds ${SOAK_MIN * 60 + 7200}`], { stdio: ['ignore', 'pipe', 'ignore'] });
process.on('exit', () => { spawnSync('taskkill', ['/PID', String(despierto.pid), '/T', '/F']); });
await new Promise((ok, ko) => {
  despierto.stdout.once('data', ok); despierto.once('error', ko);
  despierto.once('exit', () => ko(new Error('El sistema no aceptó la petición de no suspenderse')));
  setTimeout(() => ko(new Error('Sin respuesta a la petición de no suspenderse')), 60000).unref();
});

const PERFIL_ROAMING = join(process.env.APPDATA, ID);
const PERFIL_LOCAL = join(process.env.LOCALAPPDATA, ID);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
const r1 = x => x == null ? null : Math.round(x * 10) / 10;
const mediana = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const MB = b => r1(b / 1048576);

// ---------- Procesos (PowerShell + CIM) ----------
const arr = x => Array.isArray(x) ? x : x ? [x] : [];
function arbol(raiz, lista = procesos()) {
  const hijos = new Map();
  for (const p of lista) { if (!hijos.has(p.ParentProcessId)) hijos.set(p.ParentProcessId, []); hijos.get(p.ParentProcessId).push(p); }
  const raizP = lista.find(p => p.ProcessId === raiz);
  if (!raizP) return [];
  const out = [raizP]; const cola = [raizP];
  while (cola.length) {
    const p = cola.shift();
    // Un PID reutilizado por un proceso anterior a su «padre» no es hijo suyo.
    for (const h of hijos.get(p.ProcessId) ?? []) if (h.Creado >= p.Creado && !out.includes(h)) { out.push(h); cola.push(h); }
  }
  return out;
}
/** Contadores crudos por PID: memoria y tiempo de CPU acumulado (100 ns). */
function contadores(t) {
  const filas = leerContadores(t, ['WorkingSet', 'WorkingSetPrivate', 'PrivateBytes', 'PercentProcessorTime', 'Timestamp_Sys100NS']);
  return filas.map(f => ({ pid: f.IDProcess, nombre: f.Name, ws: Number(f.WorkingSet), wsPrivado: Number(f.WorkingSetPrivate), privados: Number(f.PrivateBytes), cpu100ns: Number(f.PercentProcessorTime), ts: Number(f.Timestamp_Sys100NS) }));
}
/** Categoría de un proceso del árbol para separar el consumo propio del ajeno. */
const PROVEEDORES = /^(codex|claude|opencode|agy|antigravity|gemini)/i;
function categoria(nombre, padres) {
  const n = nombre.replace(/#\d+$/, '');
  if (n === 'filigranas') return 'filigranas';
  if (n === 'msedgewebview2') return 'webview2';
  // Un conhost o node que cuelga de un proveedor es parte del proveedor.
  if (PROVEEDORES.test(n) || padres.some(p => PROVEEDORES.test(p))) return 'proveedores';
  return 'otros';
}
function memoria(raiz) {
  const t = arbol(raiz); const c = contadores(t);
  const porPid = new Map(t.map(p => [p.ProcessId, p]));
  const padres = pid => { const out = []; let p = porPid.get(pid); while (p && p.ProcessId !== raiz) { p = porPid.get(p.ParentProcessId); if (p) out.push(p.Name.replace(/\.exe$/i, '')); } return out; };
  const suma = (k, xs = c) => xs.reduce((s, x) => s + x[k], 0);
  const cat = x => categoria(x.nombre, padres(x.pid));
  const categorias = {};
  for (const k of ['filigranas', 'webview2', 'proveedores', 'otros']) { const xs = c.filter(x => cat(x) === k); categorias[k] = { procesos: xs.length, wsPrivadoMB: MB(suma('wsPrivado', xs)) }; }
  return { procesos: c.length, wsPrivadoMB: MB(suma('wsPrivado')), wsTotalMB: MB(suma('ws')), privadosMB: MB(suma('privados')), categorias,
    detalle: c.map(x => ({ pid: x.pid, nombre: x.nombre, categoria: cat(x), tipo: porPid.get(x.pid)?.Tipo ?? null, wsPrivadoMB: MB(x.wsPrivado) })) };
}
/** Resumen de memoria para seguir el crecimiento por fases: categorías, GPU y renderers de WebView2, heap JS y nodos. */
async function resumenMemoria(raiz, cdp, esperada = 'app') {
  const inicial = await cdp.eval(MARCAR_VISTA);
  const m = memoria(raiz);
  const wv = m.detalle.filter(x => x.categoria === 'webview2');
  const { vista, ...pagina } = await cdp.eval(`({ vista: ${VISTA_MARCADA}, heapJsMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 104857.6) / 10 : null, nodosDom: document.getElementsByTagName('*').length })`);
  if (inicial !== esperada || vista !== esperada) throw new Error(`La ventana no muestra lo esperado al medir (${inicial} y ${vista} en vez de ${esperada})`);
  return { wsPrivadoMB: m.wsPrivadoMB, categorias: Object.fromEntries(Object.entries(m.categorias).map(([k, v]) => [k, v.wsPrivadoMB])),
    gpuMB: r1(wv.filter(x => x.tipo === 'gpu-process').reduce((s, x) => s + x.wsPrivadoMB, 0)),
    renderersMB: wv.filter(x => x.tipo === 'renderer').map(x => x.wsPrivadoMB).sort((a, b) => b - a),
    browserMB: r1(wv.filter(x => x.tipo === 'browser').reduce((s, x) => s + x.wsPrivadoMB, 0)), ...pagina };
}
/** CPU del árbol durante `ms`: % de la máquina y % de un núcleo. */
async function cpu(raiz, ms) {
  const t = arbol(raiz);
  const a = contadores(t); await sleep(ms); const b = contadores(t);
  let delta = 0;
  for (const x of b) { const y = a.find(z => z.pid === x.pid); if (y) delta += x.cpu100ns - y.cpu100ns; }
  const pared = (b[0]?.ts ?? 0) - (a[0]?.ts ?? 0) || ms * 1e4;
  const nucleo = delta / pared * 100;
  return { ventanaS: r1(pared / 1e7), porcentajeUnNucleo: r1(nucleo), porcentajeMaquina: Math.round(nucleo / cpus().length * 100) / 100 };
}

// ---------- CDP sobre el WebView2 ----------
async function objetivoPagina(limiteMs) {
  const fin = Date.now() + limiteMs;
  while (Date.now() < fin) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${PUERTO}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
      const p = l.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (p) return p;
    } catch { /* aún no escucha */ }
    await sleep(15);
  }
  throw new Error('El WebView2 no expuso CDP a tiempo (¿se ignora WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS?).');
}
class Cdp {
  static async conectar(url) {
    const c = new Cdp(); c.ws = new WebSocket(url); c.n = 0; c.espera = new Map();
    await new Promise((ok, ko) => { c.ws.onopen = ok; c.ws.onerror = ko; setTimeout(() => ko(new Error('CDP no abrió el WebSocket en 10 s')), 10000); });
    c.ws.onmessage = e => { const m = JSON.parse(e.data); const f = c.espera.get(m.id); if (f) { c.espera.delete(m.id); m.error ? f[1](new Error(m.error.message)) : f[0](m.result); } };
    return c;
  }
  send(method, params = {}) {
    const id = ++this.n; this.ws.send(JSON.stringify({ id, method, params }));
    // Una página que muere no contesta: sin límite, la espera quedaría sin resolver.
    return new Promise((ok, ko) => { this.espera.set(id, [ok, ko]); setTimeout(() => { if (this.espera.delete(id)) ko(new Error(`CDP sin respuesta a ${method}`)); }, 60000); });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`eval: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  async esperar(expr, ms = 15000, cada = 25) {
    const fin = Date.now() + ms;
    while (Date.now() < fin) { if (await this.eval(`!!(${expr})`).catch(() => false)) return true; await sleep(cada); }
    throw new Error(`Tiempo agotado esperando ${expr}`);
  }
  async tecla(key, code, vk, mods = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: mods });
  }
  async clic(selectorExpr) {
    // Las hojas se abren con una transición de 320 ms (--p): un clic sintético a mitad de
    // camino cae en el hueco (`<html>`). Se espera a que terminen las animaciones finitas.
    await this.esperar("!document.getAnimations().some(a => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity)", 2000, 30).catch(() => {});
    const box = await this.eval(`(() => { const el = ${selectorExpr}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`No hay elemento: ${selectorExpr}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    return box;
  }
  /** Clic que se comprueba por su efecto; si no llega, anota qué elemento había bajo el puntero y repite. */
  async clicVerificado(selectorExpr, efectoExpr, intentos, notas) {
    for (let k = 1; k <= 3; k++) {
      const box = await this.clic(selectorExpr);
      if (await this.esperar(efectoExpr, 4000).catch(() => false)) { intentos.push(k); return; }
      notas.push(await this.eval(`(() => { const e = document.elementFromPoint(${box.x}, ${box.y}); return e ? e.tagName + '.' + [...e.classList].join('.') + ' · ' + (e.textContent || '').trim().slice(0, 40) : null; })()`));
    }
    throw new Error(`El clic no surtió efecto: ${efectoExpr}`);
  }
  cerrar() { try { this.ws.close(); } catch { /* ya cerrado */ } }
}
const CTRL = 2;
/** Una paleta abierta tapa los clics: se cierra hasta que no quede ninguna. */
async function cerrarPaleta(c) {
  for (let k = 0; k < 5 && await c.eval("!!document.querySelector('.palette')"); k++) { await c.tecla('Escape', 'Escape', 27); await sleep(200); }
  if (await c.eval("!!document.querySelector('.palette')")) throw new Error('La paleta no se cierra con Escape');
}
const porTexto = (sel, texto) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.includes(${JSON.stringify(texto)}))`;

/** Graba intervalos de frame y tareas largas mientras corre `accion`. */
async function conFrames(cdp, accion) {
  await cdp.eval(`(() => { const s = window.__val = { frames: [], largas: [], vivo: true };
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) s.largas.push(Math.round(e.duration)); }).observe({ type: 'longtask' }); } catch {}
    let prev = performance.now(); const f = t => { if (!s.vivo) return; s.frames.push(t - prev); prev = t; requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
  const t0 = Date.now(); const extra = await accion(); const ms = Date.now() - t0;
  const v = await cdp.eval('(() => { window.__val.vivo = false; return window.__val; })()');
  const fr = v.frames.slice(1);
  return { duracionMs: ms, frames: fr.length, fps: r1(fr.length / (ms / 1000)), p50Ms: r1(pct(fr, 50)), p95Ms: r1(pct(fr, 95)), maxMs: r1(Math.max(0, ...fr)),
    framesSobre16_7: fr.filter(x => x > 16.7).length, tareasLargas: v.largas.length, tareaLargaMaxMs: Math.max(0, ...v.largas), ...extra };
}

// ---------- Ciclo de vida de la app ----------
// Quien acepta la conexión y no contesta también ocupa el puerto.
const cdpVivo = () => fetch(`http://127.0.0.1:${PUERTO}/json/version`, { signal: AbortSignal.timeout(2000) }).then(() => true, e => e.name === 'TimeoutError');
/** Espera a que nadie escuche en el puerto CDP: un arranque no debe engancharse a la instancia anterior. */
async function puertoCdpLibre(limiteMs = 30000) {
  const fin = Date.now() + limiteMs;
  while (Date.now() < fin) { if (!(await cdpVivo())) return true; await sleep(250); }
  return false;
}
let ultimo = null; // Último hijo lanzado, para no dejarlo abierto si algo falla.
const perfilVacio = () => !existsSync(PERFIL_ROAMING) && !existsSync(PERFIL_LOCAL);
async function lanzar() {
  if (!(await puertoCdpLibre())) throw new Error(`El puerto CDP ${PUERTO} sigue ocupado por otra instancia`);
  exigirSinActualizacionDeCli(ID);
  const perfilNuevo = perfilVacio(); // Justo antes de este arranque: uno anterior ya crea el perfil.
  const t0 = performance.now();
  const hijo = ultimo = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PUERTO}` }, stdio: 'ignore', detached: false });
  const salida = new Promise(r => hijo.once('exit', (code, signal) => r({ code, signal })));
  const pagina = await objetivoPagina(30000);
  const tCdp = performance.now() - t0;
  const cdp = await Cdp.conectar(pagina.webSocketDebuggerUrl);
  await cdp.esperar("document.querySelector('.desk')", 30000, 5);
  const tDesk = performance.now() - t0;
  const pintado = await cdp.eval(`(() => { const p = Object.fromEntries(performance.getEntriesByType('paint').map(e => [e.name, Math.round(e.startTime)]));
    const lcp = performance.getEntriesByType('largest-contentful-paint').at(-1); const nav = performance.getEntriesByType('navigation')[0];
    return { fcp: p['first-contentful-paint'] ?? null, lcp: lcp ? Math.round(lcp.startTime) : null, domContentLoaded: nav ? Math.round(nav.domContentLoadedEventEnd) : null, desdeOrigen: Math.round(performance.now()) }; })()`);
  const deskEnPaginaMs = await cdp.eval("Math.round(performance.now())");
  // Tras medir (solo se ha leído el DOM) y antes de cualquier IPC del arnés: el WebView2 debe usar la carpeta del perfil aislado y el puerto CDP, ser suyo.
  try { const propio = arbol(hijo.pid); exigirWebviewAislado(propio, ID); exigirPuertoPropio(PUERTO, propio); } catch (e) { cdp.cerrar(); spawnSync('taskkill', ['/PID', String(hijo.pid), '/T', '/F']); throw e; }
  // Las pruebas aisladas no deben actualizar las CLI reales del equipo (#305). Segunda comprobación, con la app ya abierta.
  if (await cdp.eval("window.__TAURI_INTERNALS__.invoke('tools_auto_update', {})").catch(() => null) !== false) {
    cdp.cerrar(); spawnSync('taskkill', ['/PID', String(hijo.pid), '/T', '/F']); // árbol completo
    throw new Error('No consta que la actualización automática de CLI esté apagada en el perfil aislado.');
  }
  const ipcLentas = await cdp.eval(`performance.getEntriesByType('resource').filter(e => /ipc\\.localhost/.test(e.name))
    .map(e => ({ cmd: decodeURIComponent(e.name.split('/').pop()), inicioMs: Math.round(e.startTime), ms: Math.round(e.duration) }))
    .filter(e => e.ms >= 100).sort((a, b) => b.ms - a.ms).slice(0, 8)`);
  return { hijo, salida, cdp, medida: { perfilNuevo, hastaCdpMs: Math.round(tCdp), hastaDeskMs: Math.round(tDesk), deskEnPaginaMs, webview: pintado, ipcLentas } };
}
async function cerrar(app) {
  const antes = arbol(app.hijo.pid);
  if (!antes.length) throw new Error('La app terminó antes de pedirle el cierre'); // Sin árbol, «0 huérfanos» no probaría nada.
  app.cdp.cerrar();
  const t0 = performance.now();
  const orden = spawnSync('taskkill', ['/PID', String(app.hijo.pid)], { encoding: 'utf8' }); // WM_CLOSE, sin /F
  const fin = await Promise.race([app.salida, sleep(60000).then(() => null)]);
  const cierreMs = fin && Math.round(performance.now() - t0); // Sin cierre observado no hay medida.
  exigir(orden.status === 0 && fin?.code === 0, `cierre anómalo: ${fin ? fin.code ?? fin.signal : 'no terminó en 60 s'} (taskkill ${orden.status})`);
  const puertoLibre = await puertoCdpLibre(20000);
  await sleep(3000); // margen para que WebView2 y los hijos terminen
  const vivos = procesos();
  const huerfanos = antes.filter(p => vivos.some(v => v.ProcessId === p.ProcessId && v.Creado === p.Creado))
    .map(p => ({ pid: p.ProcessId, nombre: p.Name }));
  return { salida: fin, cierreMs, puertoCdpLibre: puertoLibre, procesosAntes: antes.map(p => p.Name), huerfanos };
}

const CAPTURAS = join(SALIDA, '..', 'nativo-windows-capturas');
async function capturar(cdp, nombre) {
  mkdirSync(CAPTURAS, { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(CAPTURAS, `${nombre}.png`), Buffer.from(data, 'base64'));
  return `nativo-windows-capturas/${nombre}.png`;
}
const texto = (cdp, sel) => cdp.eval(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 400)`);
const puertoLibre = puerto => ps(`@(Get-NetTCPConnection -LocalPort ${puerto} -State Listen -ErrorAction SilentlyContinue).Count`) === 0;

// ---------- Datos de prueba ----------
const RESPUESTA_QR = `quick-run ${Date.now()}`; // Exclusiva de esta pasada: distingue el fixture de otro servidor.
const respuestaQr = () => fetch('http://127.0.0.1:4719/', { signal: AbortSignal.timeout(10000) }).then(r => r.text()).catch(e => String(e));
function prepararRepo() {
  const raiz = join(TRABAJO, 'raiz'); const repo = join(raiz, 'diff-grande');
  // Repositorios desechables: sin la firma ni los hooks del usuario. `status` es nulo si Git no llega a arrancar.
  const gitEn = cwd => (...a) => { const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${a[0]}: ${r.error?.message ?? r.stderr}`); };
  const git = gitEn(repo);
  if (!existsSync(join(repo, '.git'))) {
    mkdirSync(repo, { recursive: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'validacion@filigranas.invalid'); git('config', 'user.name', 'Validacion');
    const lineas = Array.from({ length: 20000 }, (_, i) => `linea ${i + 1}: contenido estable de prueba para medir el diff nativo`);
    writeFileSync(join(repo, 'grande.txt'), lineas.join('\n') + '\n');
    git('add', '.'); git('commit', '-q', '-m', 'base');
    lineas[9999] = 'linea 10000: CAMBIADA en la validacion nativa';
    lineas[14999] = 'linea 15000: CAMBIADA en la validacion nativa';
    writeFileSync(join(repo, 'grande.txt'), lineas.join('\n') + '\n');
  }
  // RF-15: proyecto con `dev` en package.json y un servidor que anuncia su puerto.
  const qr = join(raiz, 'quick-run');
  if (!existsSync(join(qr, '.git'))) {
    mkdirSync(qr, { recursive: true });
    writeFileSync(join(qr, 'package.json'), JSON.stringify({ name: 'quick-run', private: true, scripts: { dev: 'node server.mjs --port 4719' } }, null, 2) + '\n');
    writeFileSync(join(qr, 'server.mjs'), "import { createServer } from 'node:http';\nconst port = Number(process.argv[process.argv.indexOf('--port') + 1]);\ncreateServer((_q, r) => r.end('" + RESPUESTA_QR + "')).listen(port, '127.0.0.1', () => console.log(`Listo en http://127.0.0.1:${port}/`));\n");
    gitEn(qr)('init', '-q', '-b', 'main');
  }
  return { raiz, repo, qr };
}

// ---------- Ejecución ----------
const resultado = {
  fecha: new Date().toISOString(), equipo: { cpu: cpus()[0]?.model, nucleosLogicos: cpus().length, ramGB: r1(totalmem() / 2 ** 30), windows: `${osVersion()} ${release()}` },
  webview2: (() => { try { return arr(ps("(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv | ConvertTo-Json"))[0]; } catch { return null; } })(),
  binario: { ruta: EXE, bytes: statSync(EXE).size, sha256: createHash('sha256').update(readFileSync(EXE)).digest('hex') },
  identificador: ID, perfil: { roaming: PERFIL_ROAMING, local: PERFIL_LOCAL, vacioAlEmpezar: perfilVacio() },
  arranques: [], cierresTempranos: [], reposo: null, interaccion: {}, terminal: null, cierres: [], soak: [], errores: [], memoriaPorFase: [],
};
/** Poscondición: si no se cumple, el detalle queda en el resultado y la batería no termina con éxito. */
function exigir(ok, que) { if (!ok) { resultado.errores.push(que); log('FALLO', que); } }
// El resultado se publica: la carpeta del usuario se sustituye por %USERPROFILE%.
const sinUsuario = t => t.split(JSON.stringify(process.env.USERPROFILE).slice(1, -1)).join('%USERPROFILE%').split(process.env.USERPROFILE).join('%USERPROFILE%');
const guardar = () => writeFileSync(SALIDA, sinUsuario(JSON.stringify(resultado, null, 2)) + '\n');

try {
  const { raiz } = prepararRepo();
  // 0. Cierre temprano (#301): WM_CLOSE a los 4 s del arranque, con los sondeos de arranque en curso.
  for (let i = 0; i < CIERRES_TEMPRANOS; i++) {
    const app = await lanzar();
    await sleep(Math.max(0, 4000 - app.medida.hastaDeskMs));
    const cierre = await cerrar(app);
    resultado.cierresTempranos.push({ n: i + 1, perfilNuevo: app.medida.perfilNuevo, arranqueMs: app.medida.hastaDeskMs, ...cierre });
    log(`cierre temprano ${i + 1}: ${cierre.cierreMs ?? '—'} ms, huérfanos ${cierre.huerfanos.length}`);
    await sleep(1500);
  }
  // 1. Arranques.
  for (let i = 0; i < ARRANQUES; i++) {
    const app = await lanzar();
    resultado.arranques.push({ n: i + 1, ...app.medida });
    log(`arranque ${i + 1}: desk en ${app.medida.hastaDeskMs} ms`);
    if (i === 0) {
      // La raíz del espacio de trabajo apunta al repositorio temporal.
      await app.cdp.eval(`window.__TAURI_INTERNALS__.invoke('set_root', { path: ${JSON.stringify(raiz)} }).then(() => true)`);
    }
    if (i < ARRANQUES - 1) { resultado.cierres.push(await cerrar(app)); await sleep(1500); continue; }

    // 2. Reposo con la app recién abierta y quieta.
    await sleep(10000);
    const cpuReposo = await cpu(app.hijo.pid, REPOSO_S * 1000);
    resultado.reposo = { ...cpuReposo, memoria: memoria(app.hijo.pid) };
    log('reposo', JSON.stringify({ cpu: cpuReposo, ram: resultado.reposo.memoria.wsPrivadoMB }));

    // 3. Interacción medida en el WebView2 nativo.
    const c = app.cdp;
    // Memoria tras cada paso, para atribuir el crecimiento tras el uso.
    const fase = async nombre => { const r = { fase: nombre, ...(await resumenMemoria(app.hijo.pid, c)) }; resultado.memoriaPorFase.push(r); log('memoria', JSON.stringify(r)); };
    await fase('reposo');
    resultado.interaccion.reposoFrames = await conFrames(c, () => sleep(5000));
    resultado.interaccion.paleta = await conFrames(c, async () => { for (let k = 0; k < 6; k++) { await c.tecla('k', 'KeyK', 75, CTRL); await sleep(250); } await c.tecla('Escape', 'Escape', 27); });
    await cerrarPaleta(c);
    await c.esperar(`document.querySelector('section.proj[data-project-id]')`, 15000);
    await c.clic(porTexto('section.proj .prow-main', 'diff-grande'));
    await sleep(800);
    resultado.interaccion.herramientas = await conFrames(c, async () => {
      for (let ronda = 0; ronda < 2; ronda++) for (const [d, vk] of [['1', 49], ['2', 50], ['4', 52], ['5', 53], ['8', 56]]) { await c.tecla(d, `Digit${d}`, vk, CTRL); await sleep(300); }
    });
    // Larry › Cambios › grande.txt (20.000 líneas, dos cambios).
    await c.tecla('5', 'Digit5', 53, CTRL);
    await c.esperar(porTexto('.tool.entrega .pipeline li', 'Cambios'));
    // Larry muestra el proyecto activo: si el clic no lo cambió, se repite una vez.
    if (!(await c.esperar(porTexto('.tool.entrega', 'diff-grande'), 5000).catch(() => false))) {
      resultado.interaccion.reintentoProyecto = true;
      await c.clic(porTexto('section.proj .prow-main', 'diff-grande')); await sleep(1500);
      await c.tecla('5', 'Digit5', 53, CTRL);
      await c.esperar(porTexto('.tool.entrega', 'diff-grande'), 10000);
    }
    // El primer clic tras el reposo a veces no cambia la vista: se comprueba y se repite (se anota).
    resultado.interaccion.clicsCambios = []; resultado.interaccion.clicsCambiosNotas = [];
    await c.clicVerificado(porTexto('.tool.entrega .pipeline li', 'Cambios'), "document.querySelector('.change-list')", resultado.interaccion.clicsCambios, resultado.interaccion.clicsCambiosNotas)
      .catch(() => { /* lo diagnostica la espera siguiente */ });
    try {
      await c.esperar(porTexto('.change-list li', 'grande.txt'), 20000);
    } catch (e) {
      resultado.interaccion.larryDiagnostico = { texto: await texto(c, '.tool.entrega'), lista: await c.eval("document.querySelectorAll('.change-list li').length"), captura: await capturar(c, 'larry-fallo') };
      throw e;
    }
    resultado.interaccion.diffGrande = await conFrames(c, async () => {
      const t0 = Date.now();
      await c.clic(porTexto('.change-list li', 'grande.txt'));
      await c.esperar("document.querySelector('.diffview')", 30000, 10);
      const hastaDiffMs = Date.now() - t0;
      const nodos = await c.eval("document.querySelector('.diffview').childElementCount");
      for (let k = 0; k < 20; k++) { await c.eval("(() => { const w = document.querySelector('.diffview-wrap') || document.querySelector('.diffview'); w.scrollBy(0, 400); })()"); await sleep(50); }
      return { hastaDiffMs, nodosDiff: nodos };
    });
    log('diff', JSON.stringify(resultado.interaccion.diffGrande));
    await fase('tras paleta, herramientas y diff');

    resultado.capturas = { larryDiff: await capturar(c, 'larry-diff-grande') };
    await fase('tras la captura del diff');

    // 7a. Quick Run en el proyecto quick-run (RF-15).
    const qr = resultado.quickRun = {};
    try {
      if (!puertoLibre(4719)) throw new Error('el puerto 4719 ya estaba ocupado');
      await c.clic(porTexto('section.proj .prow-main', 'quick-run'));
      await sleep(800);
      await c.clic("document.querySelector('.qr-more')");
      await c.esperar("document.querySelector('[data-sugerencias] button')", 15000);
      qr.sugerencias = await c.eval("[...document.querySelectorAll('[data-sugerencias] code')].map(e => e.textContent)");
      await c.clic("document.querySelector('[data-sugerencias] button')");
      await c.clic(porTexto('.qr-form button[type=submit]', 'Guardar servicio'));
      await c.esperar("document.querySelector('.qr-list li[data-servicio]')", 15000);
      const t0 = Date.now();
      await c.clic(porTexto('.qr-list li[data-servicio] button', 'Iniciar'));
      await c.esperar("document.querySelector('.qr-list li[data-estado=running]')", 30000, 100);
      for (let k = 0; k < 40 && !(await c.eval("!!document.querySelector('[data-puerto-abierto=true]')")); k++) {
        await sleep(500); await c.clic("document.querySelector('.qr-head button[aria-label=\\'Actualizar estado\\']')").catch(() => {});
      }
      if (!(await c.eval("!!document.querySelector('[data-puerto-abierto=true]')"))) throw new Error('el puerto del servicio no llegó a responder en 20 s');
      qr.puertoRespondeMs = Date.now() - t0;
      qr.puerto = await texto(c, '.qr-port');
      qr.respondeHttp = await respuestaQr();
      if (qr.respondeHttp !== RESPUESTA_QR) throw new Error(`en el puerto 4719 no contesta el servicio de prueba: ${qr.respondeHttp.slice(0, 80)}`);
      qr.captura = await capturar(c, 'quick-run');
      await c.clic(porTexto('.qr-list li[data-servicio] button', 'Detener'));
      await c.esperar("document.querySelector('.qr-list li[data-servicio]:not([data-estado=running])')", 20000, 100);
      await sleep(1000);
      qr.puertoLiberadoAlDetener = puertoLibre(4719);
      exigir(qr.puertoLiberadoAlDetener, 'quickRun: el puerto sigue ocupado tras detener el servicio');
      // Se vuelve a iniciar para comprobar que el cierre de la app no deja el servidor huérfano.
      await c.clic(porTexto('.qr-list li[data-servicio] button', 'Iniciar'));
      await c.esperar("document.querySelector('.qr-list li[data-estado=running]')", 30000, 100);
      await c.clic("document.querySelector('.qr-head button[aria-label=\\'Cerrar detalle\\']')");
    } catch (e) { qr.error = String(e.message ?? e); resultado.errores.push(`quickRun: ${qr.error}`); }

    await fase('tras Quick Run');

    // 7b. Contenedores con el Docker del sistema (RF-21 · DEC-08).
    try {
      await c.tecla('6', 'Digit6', 54, CTRL);
      await c.esperar("document.querySelector('.tool.cont')", 10000);
      await sleep(3000);
      resultado.contenedores = { texto: await texto(c, '.tool.cont'), captura: await capturar(c, 'contenedores') };
    } catch (e) { resultado.errores.push(`contenedores: ${e.message}`); }

    await fase('tras Contenedores');

    // 7c. Ajustes › Datos (RF-28): copia, cambio posterior y restauración programada.
    const datos = resultado.datos = {};
    try {
      await c.tecla(',', 'Comma', 188, CTRL);
      await c.esperar(porTexto('.set-nav button', 'Datos'), 10000);
      datos.clics = []; datos.clicsNotas = [];
      try {
        await c.clicVerificado(porTexto('.set-nav button', 'Datos'), "document.querySelector('[data-datos]')", datos.clics, datos.clicsNotas);
      } catch (e) {
        datos.diagnostico = { seccion: await c.eval("document.querySelector('.set-nav button.on')?.textContent ?? null"), herramienta: await c.eval("[...(document.querySelector('.tool')?.classList ?? [])].join('.')"), captura: await capturar(c, 'datos-fallo') };
        throw e;
      }
      // El perfil aislado puede tener copias de pasadas anteriores: se restaura la recién creada.
      const listaCopias = "[...document.querySelectorAll('[data-copia]')].map(e => e.dataset.copia)";
      // La lista se carga tras montar la vista: sin esperarla, las copias previas saldrían vacías.
      await c.esperar("document.querySelector('[data-datos] .set-rows')", 10000);
      const preRestore = lista => lista.filter(b => b.label === 'pre-restore').map(b => b.file);
      datos.preRestorePrevias = preRestore(await c.eval("window.__TAURI_INTERNALS__.invoke('data_backups_list')"));
      const previas = await c.eval(listaCopias);
      await c.clic(porTexto('[data-datos] button', 'Crear copia'));
      await c.esperar(`${listaCopias}.some(f => !${JSON.stringify(previas)}.includes(f))`, 20000, 100);
      const nueva = (await c.eval(listaCopias)).find(f => !previas.includes(f));
      datos.copiaCreada = nueva; datos.copiasPrevias = previas.length;
      // Cambio posterior a la copia: un grupo que la restauración debe hacer desaparecer.
      // Nombre único: el perfil aislado conserva los grupos de pasadas anteriores.
      datos.grupoPosterior = `tras-la-copia-${Date.now()}`;
      await c.eval(`window.__TAURI_INTERNALS__.invoke('create_group', { name: ${JSON.stringify(datos.grupoPosterior)} }).then(() => true)`);
      // Sin el grupo antes del reinicio, su ausencia después no probaría nada.
      if (!JSON.stringify(await c.eval("window.__TAURI_INTERNALS__.invoke('get_workspace')")).includes(datos.grupoPosterior)) throw new Error('El grupo posterior no se creó');
      const fila = `[data-copia=${JSON.stringify(nueva)}]`;
      await c.clic(porTexto(`${fila} button`, 'Restaurar')); await c.clic(porTexto(`${fila} button`, 'onfirmar'));
      await c.esperar("document.querySelector('[data-restore-pending]')", 10000);
      datos.pendiente = true;
      datos.captura = await capturar(c, 'ajustes-datos');
    } catch (e) { datos.error = String(e.message ?? e); resultado.errores.push(`datos: ${datos.error}`); }
    await c.tecla('Escape', 'Escape', 27);
    await fase('tras Ajustes › Datos');

    // 4. Terminal real: su shell debe colgar del árbol de la app.
    const antesTerm = new Set(arbol(app.hijo.pid).map(p => p.ProcessId));
    await c.tecla('`', 'Backquote', 192, CTRL);
    await c.esperar("document.querySelector('.xterm')", 20000);
    const shell = basename(process.env.ComSpec ?? 'cmd.exe').toLowerCase(); // El que lanza portable-pty en Windows.
    let nuevos, abierta = false;
    for (const limite = Date.now() + 20000; !abierta && Date.now() < limite;) {
      await sleep(2500);
      nuevos = arbol(app.hijo.pid).filter(p => !antesTerm.has(p.ProcessId)).map(p => p.Name);
      abierta = nuevos.some(n => n.toLowerCase() === shell);
    }
    resultado.terminal = { abierta, procesosNuevos: nuevos };
    exigir(abierta, `terminal: no apareció ${shell} en el árbol de la app`);
    resultado.memoriaTrasUso = memoria(app.hijo.pid);
    await fase('tras la terminal');
    // ¿Se libera? Se oculta la terminal, se vuelve al escritorio y se deja la app quieta 60 s.
    await c.tecla('`', 'Backquote', 192, CTRL); await sleep(500);
    await c.tecla('Escape', 'Escape', 27);
    await sleep(60000);
    await fase('60 s en reposo tras el uso');
    resultado.gcForzado = await app.cdp.send('HeapProfiler.collectGarbage').then(() => true, () => false); await sleep(5000);
    await fase('tras forzar la recolección de basura');
    // Consumo propio tras el uso, medido directamente: la misma ventana en about:blank da el suelo de
    // WebView2 de esta sesión. Después se vuelve a la app (recarga) para seguir con el cierre.
    {
      const url = await c.eval('location.href');
      const usada = resultado.memoriaPorFase.at(-1);
      await c.send('Page.navigate', { url: 'about:blank' }); await c.esperar("location.href === 'about:blank'"); await sleep(60000);
      const blank = await resumenMemoria(app.hijo.pid, c, 'blank');
      resultado.memoriaPorFase.push({ fase: 'about:blank tras el uso (suelo de la misma sesión)', ...blank });
      resultado.consumoPropioTrasUsoMB = r1(usada.categorias.filigranas + usada.categorias.webview2 - blank.categorias.webview2);
      log('memoria', JSON.stringify({ blank, consumoPropioTrasUsoMB: resultado.consumoPropioTrasUsoMB }));
      await c.send('Page.navigate', { url }); await c.esperar("document.querySelector('.desk')", 30000, 25);
    }

    // 6. Estabilidad prolongada opcional.
    // Termina por tiempo transcurrido, no por número de muestras (~1 por minuto). Un hueco largo sin
    // muestras válidas (suspensión, bloqueo o fallos), también al principio o al final, invalida la prueba:
    // el reloj avanza sin que la app se observe. Solo cuentan los intentos que terminan dentro de la ventana:
    // uno tardío queda en el registro, sin validar ni invalidar.
    if (SOAK_MIN > 0) {
      const inicio = Date.now(), fin = inicio + SOAK_MIN * 60000;
      const registro = `${SALIDA}.${new Date(inicio).toISOString().replace(/[:.]/g, '-')}.soak.jsonl`; // uno por pasada
      const s = resultado.soakResumen = { inicio: new Date(inicio).toISOString(), minutosPedidos: SOAK_MIN, minutosObservados: 0, muestras: 0, fallidas: 0, tardias: 0, huecos: [], completa: false };
      log('soak', `inicio: ${SOAK_MIN} min`);
      let valida = inicio, observadoMs = 0, seguidas = 0; // `valida`: última muestra válida
      const exigirVivos = () => {
        // Un proceso terminado por señal tiene `exitCode` nulo y `signalCode` definido.
        const estado = h => h.exitCode ?? h.signalCode;
        if (estado(app.hijo) !== null) throw new Error(`La app se cerró durante la prueba prolongada (${estado(app.hijo)})`);
        if (estado(despierto) !== null) throw new Error('Terminó el proceso que impide la suspensión');
      };
      const hueco = hasta => {
        if (hasta - valida <= 180000) return false;
        s.huecos.push({ desde: new Date(valida).toISOString(), hasta: new Date(hasta).toISOString(), segundos: Math.round((hasta - valida) / 1000) });
        return true;
      };
      while (Date.now() < fin) {
        exigirVivos();
        let muestra, fallo = false;
        try {
          // La paleta debe abrirse y cerrarse: que CDP acepte teclas no prueba que la app responda.
          await cerrarPaleta(c); await c.eval('document.activeElement?.blur()');
          await c.tecla('k', 'KeyK', 75, CTRL); await c.esperar("document.querySelector('.palette')", 5000); await sleep(200); await cerrarPaleta(c);
          const u = await cpu(app.hijo.pid, Math.min(55000, Math.max(5000, fin - Date.now() - 30000))); // 30 s para acabar la última dentro
          const mem = await resumenMemoria(app.hijo.pid, c);
          muestra = { ...mem, procesos: arbol(app.hijo.pid).length, cpuMaquina: u.porcentajeMaquina };
        } catch (e) {
          // Un fallo suelto de medida no tira ocho horas de prueba; cinco seguidos, sí.
          muestra = { error: String(e.message ?? e) }; fallo = true;
        }
        const ahora = Date.now(), tardia = ahora > fin;
        muestra = { fecha: new Date(ahora).toISOString(), minuto: r1((ahora - inicio) / 60000), ...(tardia && { tardia }), ...muestra };
        if (tardia) s.tardias++;
        else if (fallo) { s.fallidas++; seguidas++; }
        else {
          s.muestras++; seguidas = 0;
          if (!hueco(ahora)) observadoMs += ahora - valida;
          valida = ahora; s.minutosObservados = r1(observadoMs / 60000);
        }
        resultado.soak.push(muestra); appendFileSync(registro, JSON.stringify(muestra) + '\n');
        if (resultado.soak.length % 10 === 0) { log('soak', JSON.stringify(muestra)); guardar(); }
        if (seguidas >= 5) throw new Error(`Cinco muestras seguidas fallidas: ${muestra.error}`);
        if (fallo) await sleep(5000);
      }
      hueco(fin); // Tramo final de la ventana.
      await sleep(100); // Deja que Node procese una salida ocurrida durante las consultas síncronas.
      exigirVivos();
      s.completa = s.muestras > 0 && s.huecos.length === 0;
      if (!s.completa) resultado.errores.push(`soak: ${s.muestras} muestras válidas y ${s.huecos.length} huecos de más de 3 min sin ellas`);
      log('soak', JSON.stringify(s));
    }

    // 5. Cierre final con terminal y servicio de Quick Run abiertos.
    // Sin el servicio en marcha antes del cierre, un puerto libre después no probaría nada.
    qr.enMarchaAlCerrarApp = await respuestaQr() === RESPUESTA_QR;
    resultado.cierres.push(await cerrar(app));
    qr.puertoLiberadoAlCerrarApp = puertoLibre(4719);
    if (!qr.error) exigir(qr.enMarchaAlCerrarApp && qr.puertoLiberadoAlCerrarApp, 'quickRun: el servicio no estaba en marcha al cerrar la app o no liberó el puerto');

    // 7d. Reinicio: la restauración programada se aplica antes de abrir la base.
    if (resultado.datos?.pendiente) {
      await sleep(1500);
      const tras = await lanzar();
      const ws = await tras.cdp.eval("window.__TAURI_INTERNALS__.invoke('get_workspace')");
      const copias = await tras.cdp.eval("window.__TAURI_INTERNALS__.invoke('data_backups_list')");
      resultado.datos.trasReinicio = {
        arranqueMs: tras.medida.hastaDeskMs,
        grupoPosteriorPresente: JSON.stringify(ws).includes(resultado.datos.grupoPosterior),
        preRestoreNueva: copias.some(b => b.label === 'pre-restore' && !resultado.datos.preRestorePrevias.includes(b.file)),
        etiquetas: copias.map(b => b.label),
        pendiente: (await tras.cdp.eval("window.__TAURI_INTERNALS__.invoke('data_restore_status')")).pending,
      };
      const restaurada = r => !r.grupoPosteriorPresente && r.preRestoreNueva && r.pendiente === false;
      exigir(restaurada(resultado.datos.trasReinicio), 'datos: la restauración no se aplicó como se esperaba');
      resultado.capturas.inicio = await capturar(tras.cdp, 'inicio');

      // 7e. Exportar, importar y cancelar (RF-28 · #289). Los diálogos de archivo son del
      // sistema: se invoca el mismo IPC que la vista llama con la ruta elegida.
      const d = resultado.datos;
      const invocar = (cdp, cmd, args = {}) => cdp.eval(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
      try {
        const manual = copias.find(b => b.file === d.copiaCreada) ?? copias.find(b => b.label === 'manual');
        const destino = join(TRABAJO, `exportada-${Date.now()}.sqlite3`);
        await invocar(tras.cdp, 'data_backup_export', { file: manual.file, dest: destino });
        d.exportada = { bytes: statSync(destino).size, fueraDelPerfil: !destino.startsWith(PERFIL_ROAMING) && !destino.startsWith(PERFIL_LOCAL) };
        // Cambio posterior a la exportación: la importación debe hacerlo desaparecer.
        d.grupoTrasExportar = `tras-exportar-${Date.now()}`;
        await invocar(tras.cdp, 'create_group', { name: d.grupoTrasExportar });
        if (!JSON.stringify(await invocar(tras.cdp, 'get_workspace')).includes(d.grupoTrasExportar)) throw new Error('El grupo posterior a la exportación no se creó');
        d.importacion = { preRestorePrevias: (await invocar(tras.cdp, 'data_backups_list')).filter(b => b.label === 'pre-restore').map(b => b.file) };
        d.importacion.programada = (await invocar(tras.cdp, 'data_restore_schedule', { file: null, path: destino })).pending;
        exigir(d.importacion.programada === true, 'datos: la importación no quedó programada');
      } catch (e) { d.errorExportarImportar = String(e.message ?? e); resultado.errores.push(`datos (exportar/importar): ${d.errorExportarImportar}`); }
      resultado.cierres.push(await cerrar(tras));

      if (d.importacion?.programada) {
        await sleep(1500);
        const tras2 = await lanzar();
        const ws2 = await tras2.cdp.eval("window.__TAURI_INTERNALS__.invoke('get_workspace')");
        const copias2 = await invocar(tras2.cdp, 'data_backups_list');
        d.importacion.trasReinicio = {
          arranqueMs: tras2.medida.hastaDeskMs,
          grupoPosteriorPresente: JSON.stringify(ws2).includes(d.grupoTrasExportar),
          preRestoreNueva: copias2.some(b => b.label === 'pre-restore' && !d.importacion.preRestorePrevias.includes(b.file)),
          etiquetas: copias2.map(b => b.label),
          pendiente: (await invocar(tras2.cdp, 'data_restore_status')).pending,
        };
        exigir(restaurada(d.importacion.trasReinicio), 'datos: la importación no se aplicó como se esperaba');
        // Cancelar desde la vista: se programa una restauración y se pulsa «Cancelar».
        try {
          await invocar(tras2.cdp, 'data_restore_schedule', { file: copias2[0].file, path: null });
          const c2 = tras2.cdp;
          await c2.tecla(',', 'Comma', 188, CTRL);
          await c2.esperar(porTexto('.set-nav button', 'Datos'), 10000);
          await c2.clicVerificado(porTexto('.set-nav button', 'Datos'), "document.querySelector('[data-restore-pending]')", [], []);
          await c2.clic(porTexto('[data-restore-pending] button', 'Cancelar'));
          await c2.esperar("!document.querySelector('[data-restore-pending]')", 10000);
          d.cancelar = { pendienteTrasCancelar: (await invocar(c2, 'data_restore_status')).pending, nota: await texto(c2, '[data-datos]') };
          exigir(d.cancelar.pendienteTrasCancelar === false, 'datos: cancelar no retiró la restauración pendiente');
        } catch (e) { d.errorCancelar = String(e.message ?? e); resultado.errores.push(`datos (cancelar): ${d.errorCancelar}`); }
        resultado.cierres.push(await cerrar(tras2));
      }
    }
  }
} catch (e) {
  resultado.errores.push(String(e?.stack ?? e));
  console.error(e);
}
// Un fallo no debe dejar abierta la app de prueba ni su puerto.
if (ultimo && ultimo.exitCode === null && ultimo.signalCode === null) exigir(spawnSync('taskkill', ['/PID', String(ultimo.pid), '/T', '/F']).status === 0, 'limpieza: puede seguir abierta la app de prueba');
const ar = resultado.arranques;
resultado.resumen = {
  primerArranqueMs: ar[0]?.hastaDeskMs ?? null, primerArranqueEnFrio: ar[0]?.perfilNuevo ?? null,
  arranqueCalienteMedianaMs: mediana(ar.slice(1).map(a => a.hastaDeskMs)),
  ramReposoPrivadaMB: resultado.reposo?.memoria.wsPrivadoMB ?? null,
  ramReposoPorCategoriaMB: Object.fromEntries(Object.entries(resultado.reposo?.memoria.categorias ?? {}).map(([k, v]) => [k, v.wsPrivadoMB])),
  cpuReposoMaquina: resultado.reposo?.porcentajeMaquina ?? null,
  deskEnPaginaMedianaMs: mediana(ar.map(a => a.deskEnPaginaMs)),
  cierreTempranoMaxMs: resultado.cierresTempranos.length && resultado.cierresTempranos.every(c => c.cierreMs !== null) ? Math.max(...resultado.cierresTempranos.map(c => c.cierreMs)) : null,
  huerfanos: [...resultado.cierres, ...resultado.cierresTempranos].reduce((s, c) => s + c.huerfanos.length, 0),
};
guardar();
log('resumen', JSON.stringify(resultado.resumen));
process.exit(resultado.errores.length ? 1 : 0);
