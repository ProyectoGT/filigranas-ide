#!/usr/bin/env node
/**
 * Suelo de memoria de WebView2 (#292): misma ventana nativa de Filigranas, en reposo con la
 * app y después navegada a about:blank. La diferencia es el coste de la UI sobre el runtime.
 * Working set privado por categoría y por tipo de proceso de WebView2.
 *
 * Uso (Windows, binario compilado con un identificador aislado, ver nativo-windows-medir.mjs):
 *   node scripts/validacion-v41/nativo-windows-suelo-webview2.mjs --exe <filigranas.exe> \
 *     --identificador com.filigranas.ide.validacion --salida <resultado.json> [--reposo 60]
 *
 * Las mismas salvaguardas que el arnés (`nativo-windows-guardas.mjs`), comprobadas antes de
 * arrancar la app: identificador aislado compilado en el binario y actualización automática de
 * CLI sin activar. Después, que el WebView2 use la carpeta del perfil aislado.
 * `--salida` es obligatoria para no sobrescribir por descuido el resultado publicado.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MARCAR_VISTA, VISTA, VISTA_MARCADA, exigirBinarioAislado, exigirPuertoPropio, exigirSinActualizacionDeCli, exigirWebviewAislado, leerContadores, procesos, ps as consulta } from './nativo-windows-guardas.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const EXE = resolve(arg('exe', '')); const ID = arg('identificador', '');
const REPOSO = Number(arg('reposo', 60)) * 1000;
if (!arg('salida')) throw new Error('Falta --salida <resultado.json>');
const SALIDA = resolve(arg('salida'));
const PUERTO = 9351;
exigirBinarioAislado(EXE, ID);
exigirSinActualizacionDeCli(ID);
const binario = readFileSync(EXE);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const MB = b => Math.round(b / 104857.6) / 10;
const ps = s => { const v = consulta(s); return Array.isArray(v) ? v : [v]; };
const PROVEEDORES = /^(codex|claude|opencode|agy|antigravity|gemini)/i;

function arbol(raiz) {
  const l = procesos();
  const out = [l.find(p => p.ProcessId === raiz)].filter(Boolean);
  // Un PID reutilizado por un proceso anterior a su «padre» no es hijo suyo.
  for (let i = 0; i < out.length; i++) for (const p of l) if (p.ParentProcessId === out[i].ProcessId && p.Creado >= out[i].Creado && !out.includes(p)) out.push(p);
  return out;
}
function memoria(raiz) {
  const t = arbol(raiz); const porPid = new Map(t.map(p => [p.ProcessId, p]));
  const f = leerContadores(t, ['WorkingSetPrivate']);
  const categoria = p => {
    const n = p.Name.replace(/\.exe$/i, '');
    if (n === 'filigranas') return 'filigranas';
    if (n === 'msedgewebview2') return 'webview2';
    // Un conhost o node solo es del proveedor si cuelga de uno.
    for (let q = p; q; q = porPid.get(q.ParentProcessId)) if (PROVEEDORES.test(q.Name)) return 'proveedores';
    return 'otros';
  };
  const categorias = {}; const webview2 = []; const otros = []; let total = 0;
  for (const x of f) {
    const p = porPid.get(x.IDProcess); if (!p) continue;
    const b = Number(x.WorkingSetPrivate); total += b;
    const k = categoria(p); categorias[k] = MB((categorias[k] ?? 0) * 1048576 + b);
    if (k === 'webview2') webview2.push({ tipo: p.Tipo, wsPrivadoMB: MB(b) });
    if (k === 'otros') otros.push({ nombre: p.Name, padre: porPid.get(p.ParentProcessId)?.Name ?? null, wsPrivadoMB: MB(b) });
  }
  return { totalMB: MB(total), categorias, webview2: webview2.sort((a, b) => b.wsPrivadoMB - a.wsPrivadoMB), otros };
}

const conTiempo = (p, ms, que) => Promise.race([p, sleep(ms).then(() => { throw new Error(`Tiempo agotado: ${que}`); })]);
// Con el puerto ocupado, la sonda se conectaría a la ventana de otra instancia.
if (await fetch(`http://127.0.0.1:${PUERTO}/json/version`, { signal: AbortSignal.timeout(2000) }).then(() => true, e => e.name === 'TimeoutError')) throw new Error(`El puerto CDP ${PUERTO} está ocupado por otra instancia`);
const h = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PUERTO}` }, stdio: 'ignore' });
const fin = new Promise(r => h.once('exit', (codigo, senal) => r(codigo ?? senal)));
const matar = () => h.exitCode === null && h.signalCode === null && spawnSync('taskkill', ['/PID', String(h.pid), '/T', '/F']);
const fases = [];
try {
  let page; for (const limite = Date.now() + 30000; Date.now() < limite && !page;) { try { page = (await (await fetch(`http://127.0.0.1:${PUERTO}/json/list`, { signal: AbortSignal.timeout(2000) })).json()).find(t => t.type === 'page'); } catch { /* aún no */ } if (!page) await sleep(20); }
  if (!page) throw new Error('El WebView2 no expuso CDP en 30 s');
  const propio = arbol(h.pid); exigirWebviewAislado(propio, ID); exigirPuertoPropio(PUERTO, propio);
  const ws = new WebSocket(page.webSocketDebuggerUrl); await conTiempo(new Promise(r => ws.onopen = r), 10000, 'conexión CDP');
  let id = 0;
  const send = (method, params = {}) => conTiempo(new Promise(r => { const n = ++id; ws.addEventListener('message', function f(e) { const m = JSON.parse(e.data); if (m.id === n) { ws.removeEventListener('message', f); r(m.result); } }); ws.send(JSON.stringify({ id: n, method, params })); }), 15000, method);
  const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
  // Un único plazo, también para cada evaluación. Los errores mientras cambia el documento se reintentan.
  const esperar = async (expr, ms) => {
    for (const limite = Date.now() + ms; Date.now() < limite; await sleep(20)) {
      if (await Promise.race([ev(expr).catch(() => false), sleep(limite - Date.now())]) === true && Date.now() <= limite) return;
    }
    throw new Error(`No se cumplió en ${ms / 1000} s: ${expr}`);
  };
  await esperar(`${VISTA} === 'app'`, 30000);
  // Un rechazo o una respuesta ausente no es `false`: también aborta.
  if (await ev("window.__TAURI_INTERNALS__.invoke('tools_auto_update', {})") !== false) throw new Error('No consta que la actualización automática de CLI esté apagada en el perfil aislado');
  await ev(MARCAR_VISTA);
  await sleep(REPOSO);
  const heap = await send('Runtime.getHeapUsage');
  fases.push({ fase: 'app en reposo', heapJsMB: MB(heap.usedSize), nodosDom: await ev('document.getElementsByTagName("*").length'), ...memoria(h.pid) });
  await esperar(`${VISTA_MARCADA} === 'app'`, 5000); // El mismo documento durante el reposo y la medida.
  console.log(JSON.stringify(fases.at(-1)));
  const nav = await send('Page.navigate', { url: 'about:blank' });
  if (!nav || nav.errorText) throw new Error(`No se pudo navegar a about:blank: ${nav?.errorText ?? 'error de CDP'}`);
  await esperar(`${VISTA} === 'blank'`, 15000);
  await ev(MARCAR_VISTA);
  await sleep(REPOSO);
  fases.push({ fase: 'about:blank en reposo', ...memoria(h.pid) });
  await esperar(`${VISTA_MARCADA} === 'blank'`, 5000);
  console.log(JSON.stringify(fases.at(-1)));
  ws.close();
  const orden = spawnSync('taskkill', ['/PID', String(h.pid)]); // WM_CLOSE
  const salida = await conTiempo(fin, 60000, 'cierre');
  if (orden.status !== 0 || salida !== 0) throw new Error(`Cierre anómalo de la app: ${salida} (taskkill ${orden.status})`);
} catch (e) { const r = matar(); if (r && r.status !== 0) console.error(`La limpieza falló: puede seguir abierta la app de prueba (PID ${h.pid})`); throw e; }

const webview2 = ps("(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv | ConvertTo-Json")[0] ?? null;
const resultado = { fecha: new Date().toISOString(), webview2, binarioSha256: createHash('sha256').update(binario).digest('hex'), identificador: ID, reposoS: REPOSO / 1000, fases,
  costeUiMB: Math.round((fases[0].categorias.webview2 - fases[1].categorias.webview2) * 10) / 10 };
writeFileSync(SALIDA, JSON.stringify(resultado, null, 2) + '\n');
console.log('coste de la UI sobre el runtime (MB):', resultado.costeUiMB);
