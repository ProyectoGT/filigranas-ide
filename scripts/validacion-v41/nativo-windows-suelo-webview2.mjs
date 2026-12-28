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
 * Las mismas salvaguardas que el arnés: rechaza el identificador de producción, exige que el
 * binario lo contenga y que el WebView2 use la carpeta del perfil aislado antes de evaluar nada,
 * y aborta si la actualización automática de CLI está activa (detecta; la prevención es #305).
 * `--salida` es obligatoria para no sobrescribir por descuido el resultado publicado.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const EXE = resolve(arg('exe', '')); const ID = arg('identificador', '');
const REPOSO = Number(arg('reposo', 60)) * 1000;
if (!arg('salida')) throw new Error('Falta --salida <resultado.json>');
const SALIDA = resolve(arg('salida'));
const PUERTO = 9351;
if (ID === 'com.filigranas.ide' || !ID.includes('validacion')) throw new Error(`Identificador no aislado: ${ID}`);
const binario = readFileSync(EXE);
if (!binario.includes(Buffer.from(ID))) throw new Error(`El binario no se compiló con el identificador ${ID}`);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const MB = b => Math.round(b / 104857.6) / 10;
const ps = s => { const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', s], { encoding: 'utf8', maxBuffer: 64 << 20 }); if (r.status) throw new Error(r.stderr); const o = r.stdout.trim(); const v = o ? JSON.parse(o) : []; return Array.isArray(v) ? v : [v]; };
const PROVEEDORES = /^(codex|claude|opencode|agy|antigravity|gemini)/i;

function arbol(raiz) {
  const l = ps("Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,@{n='Creado';e={$_.CreationDate.ToFileTimeUtc()}},@{n='Tipo';e={if ($_.CommandLine -match '--type=(\\S+)') { $Matches[1] } elseif ($_.Name -eq 'msedgewebview2.exe') { 'browser' } else { $null }}},@{n='Datos';e={if ($_.CommandLine -match '--user-data-dir=(\\S+)') { $Matches[1] } else { $null }}} | ConvertTo-Json -Compress");
  const out = [l.find(p => p.ProcessId === raiz)].filter(Boolean);
  // Un PID reutilizado por un proceso anterior a su «padre» no es hijo suyo.
  for (let i = 0; i < out.length; i++) for (const p of l) if (p.ParentProcessId === out[i].ProcessId && p.Creado >= out[i].Creado && !out.includes(p)) out.push(p);
  return out;
}
function memoria(raiz) {
  const t = arbol(raiz); const porPid = new Map(t.map(p => [p.ProcessId, p]));
  const f = ps(`Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "${t.map(p => `IDProcess=${p.ProcessId}`).join(' or ')}" | Select-Object IDProcess,WorkingSetPrivate | ConvertTo-Json -Compress`);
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
const h = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PUERTO}` }, stdio: 'ignore' });
const fin = new Promise(r => h.once('exit', r));
const matar = () => spawnSync('taskkill', ['/PID', String(h.pid), '/T', '/F']);
const fases = [];
try {
  let page; for (let i = 0; i < 1500 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${PUERTO}/json/list`)).json()).find(t => t.type === 'page'); } catch { /* aún no */ } if (!page) await sleep(20); }
  if (!page) throw new Error('El WebView2 no expuso CDP en 30 s');
  const datos = [...new Set(arbol(h.pid).filter(p => p.Datos).map(p => p.Datos))];
  if (!datos.length || datos.some(d => !d.includes(ID))) throw new Error(`El WebView2 no usa el perfil aislado: ${datos.join(', ')}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl); await conTiempo(new Promise(r => ws.onopen = r), 10000, 'conexión CDP');
  let id = 0;
  const send = (method, params = {}) => conTiempo(new Promise(r => { const n = ++id; ws.addEventListener('message', function f(e) { const m = JSON.parse(e.data); if (m.id === n) { ws.removeEventListener('message', f); r(m.result); } }); ws.send(JSON.stringify({ id: n, method, params })); }), 15000, method);
  const ev = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.value;
  for (let i = 0; i < 1500 && !(await ev("!!document.querySelector('.desk')")); i++) await sleep(20);
  if (await ev("window.__TAURI_INTERNALS__.invoke('tools_auto_update', {})")) throw new Error('El perfil aislado tiene activa la actualización automática de CLI');
  await sleep(REPOSO);
  const heap = await send('Runtime.getHeapUsage');
  fases.push({ fase: 'app en reposo', heapJsMB: MB(heap.usedSize), nodosDom: await ev('document.getElementsByTagName("*").length'), ...memoria(h.pid) });
  console.log(JSON.stringify(fases.at(-1)));
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(REPOSO);
  fases.push({ fase: 'about:blank en reposo', ...memoria(h.pid) });
  console.log(JSON.stringify(fases.at(-1)));
  ws.close();
  spawnSync('taskkill', ['/PID', String(h.pid)]); // WM_CLOSE
  await conTiempo(fin, 60000, 'cierre');
} catch (e) { matar(); throw e; }

const webview2 = ps("(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv | ConvertTo-Json")[0] ?? null;
const resultado = { fecha: new Date().toISOString(), webview2, binarioSha256: createHash('sha256').update(binario).digest('hex'), identificador: ID, reposoS: REPOSO / 1000, fases,
  costeUiMB: Math.round((fases[0].categorias.webview2 - fases[1].categorias.webview2) * 10) / 10 };
writeFileSync(SALIDA, JSON.stringify(resultado, null, 2) + '\n');
console.log('coste de la UI sobre el runtime (MB):', resultado.costeUiMB);
