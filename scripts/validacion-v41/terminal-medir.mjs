#!/usr/bin/env node
/**
 * Óptico del arnés (RF-16 · CA-10 · DEC-01 · Refs #172 #175 #170): transpila la
 * clase real src/next3/ui/kittyGraphics.ts (vite → esbuild, sin dependencias
 * nuevas), la inyecta en terminal-arnez.html en el marcador KITTY, arranca el
 * relé HTTP y Chrome (headless por defecto), espera window.__resultado, toma una
 * captura, evalúa la medición en verde (Kitty, Sixel, WebGL real, true color,
 * Unicode 11, TUI) y guarda: resultados JSON, transcript PTY y PNG.
 *
 * Uso:
 *   node scripts/validacion-v41/terminal-medir.mjs [--headed] [--salida <dir>]
 *
 * Sin dependencias nuevas: Chrome + módulos estándar de Node (fetch/WebSocket)
 * y vite (ya en devDependencies, oxc) para transpilar TypeScript a JS clásico.
 * No usa el perfil del usuario: perfil temporal propio. Sale con código 1 si
 * algún criterio de la medición no está en verde.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const DIR = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(DIR, '../..');
const HEADED = process.argv.includes('--headed');
const SALIDA_ARG = process.argv.find((_, i, a) => a[i - 1] === '--salida');
const SALIDA = SALIDA_ARG ? resolve(SALIDA_ARG) : join(tmpdir(), 'opencode', 'terminal-arnez-salida');
mkdirSync(SALIDA, { recursive: true });

const CHROME_CANDIDATOS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

function log(msg) { process.stderr.write(`[medir] ${msg}\n`); }
const duerme = ms => new Promise(r => setTimeout(r, ms));

/* --- kittyGraphics: TS real → JS clásico inyectable ------------------ */
const MARCADOR = '<!-- KITTY -->';
async function preparaArnez() {
  // vite (ya en devDependencies) trae oxc para quitar los tipos de TypeScript.
  const { transformWithOxc } = await import('vite');
  const ts = readFileSync(join(REPO, 'src/next3/ui/kittyGraphics.ts'), 'utf8');
  const { code } = await transformWithOxc(ts, 'kittyGraphics.ts');
  // JS clásico encapsulado en IIFE: sin fugas de globales (el arnés declara sus
  // propias constantes) y con global explícita para el arnés.
  const kittyJs = `(function(){\n${code.replace(/^export /gm, '')}\nwindow.KittyGraphics = KittyGraphics;\n})();\n`;
  let html = readFileSync(join(REPO, 'scripts/validacion-v41/terminal-arnez.html'), 'utf8');
  if (!html.includes(MARCADOR)) throw new Error('terminal-arnez.html no contiene el marcador KITTY');
  html = html.replace(MARCADOR, () => `<script>\n${kittyJs}\n</script>`);
  // La copia vive en SALIDA (fuera del repo): las rutas relativas de assets se
  // reescriben a file:// absolutos hacia el repo real.
  const base = 'file://' + encodeURI(REPO).replace(/#/g, '%23');
  html = html.replace(/((?:src|href)=")\.\.\/\.\.\//g, `$1${base}/`);
  const destino = join(SALIDA, 'arnez.html');
  writeFileSync(destino, html);
  log(`kittyGraphics.ts transpilado e inyectado → ${destino}`);
  return destino;
}
const ARNEZ_LOCAL = await preparaArnez();

/* --- relé ---------------------------------------------------------- */
const TRANSCRIPT = join(SALIDA, 'transcript-pty.bin');
const rele = spawn(process.execPath, [join(DIR, 'terminal-relay.mjs'), '0', TRANSCRIPT], { stdio: ['ignore', 'pipe', 'inherit'] });
const relePuerto = await new Promise((ok, no) => {
  let s = '';
  const t = setTimeout(() => no(new Error('relé sin puerto')), 5000);
  rele.stdout.on('data', d => {
    s += d;
    const m = s.match(/RELE (\d+)/);
    if (m) { clearTimeout(t); ok(Number(m[1])); }
  });
  rele.on('exit', () => no(new Error('relé terminado')));
});
log(`relé en 127.0.0.1:${relePuerto}`);

/* --- chrome --------------------------------------------------------- */
const chrome = CHROME_CANDIDATOS.find(existsSync);
if (!chrome) throw new Error('Chrome/Chromium no encontrado');
const perfil = mkdtempSync(join(tmpdir(), 'arnez-chrome-'));
const args = [
  HEADED ? '' : '--headless=new',
  `--user-data-dir=${perfil}`,
  '--remote-debugging-port=0',
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--window-size=680,470',
  'about:blank',
].filter(Boolean);
const chromeProc = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] });
const wsBrowser = await new Promise((ok, no) => {
  let s = '';
  const t = setTimeout(() => no(new Error('Chrome sin DevTools')), 10000);
  chromeProc.stderr.on('data', d => {
    s += d;
    const m = s.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(t); ok(m[1]); }
  });
});
log(`chrome: ${chrome}`);

/* --- CDP ------------------------------------------------------------- */
let cdpId = 0;
const pend = new Map();
const ws = new WebSocket(wsBrowser);
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = e => no(new Error('ws: ' + e.message)); });
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
};
const cdp = (method, params = {}, sessionId) => new Promise((ok, no) => {
  const id = ++cdpId;
  pend.set(id, ok);
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  setTimeout(() => { if (pend.has(id)) { pend.delete(id); no(new Error('timeout CDP ' + method)); } }, 60000);
});

const arnezUrl = `file://${ARNEZ_LOCAL}?rele=${encodeURIComponent(`http://127.0.0.1:${relePuerto}`)}&repo=${encodeURIComponent(REPO)}`;
const ct = await cdp('Target.createTarget', { url: arnezUrl });
const targetId = ct.result && ct.result.targetId;
log('createTarget: ' + JSON.stringify(ct).slice(0, 200));
const att = await cdp('Target.attachToTarget', { targetId, flatten: true });
const sessionId = att.result && att.result.sessionId;
log('attachToTarget: ' + JSON.stringify(att).slice(0, 160));
if (!sessionId) throw new Error('sin sessionId CDP');
const ren = await cdp('Runtime.enable', {}, sessionId);
log('Runtime.enable: ' + JSON.stringify(ren).slice(0, 160));
await cdp('Page.enable', {}, sessionId);
log('arnés cargado: ' + arnezUrl);

/* consola de la página hacia el log del óptico */
ws.addEventListener('message', ev => {
  try {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.consoleAPICalled' && m.sessionId === sessionId) {
      log('página: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
    }
  } catch { /* ignora */ }
});

let resultado = null;
let ultimoEstado = '';
const valor = r => r && r.result && r.result.result && r.result.result.value;
let primera = true;
const t0 = Date.now();
while (Date.now() - t0 < 120000) {
  const r = await cdp('Runtime.evaluate', { expression: 'window.__resultado || null', returnByValue: true }, sessionId);
  if (primera) { primera = false; log('eval crudo: ' + JSON.stringify(r).slice(0, 400)); }
  if (valor(r)) { resultado = valor(r); break; }
  const e = await cdp('Runtime.evaluate', { expression: 'JSON.stringify({titulo: document.title, estado: (document.getElementById("estado")||{}).textContent, xterm: typeof Terminal, kitty: typeof window.KittyGraphics})', returnByValue: true }, sessionId);
  const ev = valor(e);
  if (ev && ev !== ultimoEstado) { ultimoEstado = ev; log('página estado: ' + ev); }
  await duerme(600);
}
if (!resultado) throw new Error('el arnés no produjo resultado (timeout)');

/* el resultado se persiste antes que cualquier extra */
writeFileSync(join(SALIDA, 'resultado-terminal.json'), resultado);
log(`resultado en ${join(SALIDA, 'resultado-terminal.json')}`);

/* captura tras el muro de evidencia (mejor esfuerzo) */
try {
  await duerme(500);
  const shot = await cdp('Page.captureScreenshot', { format: 'png' }, sessionId);
  if (shot.result && shot.result.data) writeFileSync(join(SALIDA, 'captura-terminal.png'), Buffer.from(shot.result.data, 'base64'));
  else log('captura sin datos: ' + JSON.stringify(shot).slice(0, 200));
} catch (e) { log('captura fallida: ' + String(e && e.message || e)); }

/* transcript desde el relé (además del volcado por SIGTERM) */
try {
  const t = await (await fetch(`http://127.0.0.1:${relePuerto}/transcript`)).json();
  writeFileSync(TRANSCRIPT, Buffer.from(t.b64, 'base64'));
} catch { /* mejor esfuerzo */ }

/* --- medición en verde ---------------------------------------------- */
function evaluaVerde(crudo) {
  let verdes = 0, rojos = [];
  try {
    const parsed = JSON.parse(crudo);
    const verde = parsed.verde || {};
    rojos = Object.entries(verde).filter(([, ok]) => !ok).map(([k]) => k);
    verdes = Object.keys(verde).length - rojos.length;
    const r = parsed.fases && parsed.fases.renderer ? parsed.fases.renderer.rendererTerminal : '(sin dato)';
    const g = parsed.fases && parsed.fases.gpu ? parsed.fases.gpu : {};
    log(`renderer terminal: ${r}${g.rendererAntes === 'webgl' ? ' → fallback dom: ' + JSON.stringify(g.fallback || null) : ' (sin WebGL2: fiel al entorno)'}`);
    log(`verde: ${verdes}/${Object.keys(verde).length} criterios${rojos.length ? ' · ROJOS: ' + rojos.join(', ') : ''}`);
  } catch (e) {
    rojos = ['resultado no parseable: ' + String(e && e.message || e)];
  }
  return { verdes, rojos };
}
const { verdes, rojos } = evaluaVerde(resultado);

/* --- cierre --------------------------------------------------------- */
function termina(code) {
  try { ws.close(); } catch { }
  try { chromeProc.kill('SIGTERM'); } catch { }
  try { rele.kill('SIGTERM'); } catch { }
  setTimeout(() => process.exit(code), 250);
}
process.on('uncaughtException', e => { log('error: ' + (e && e.stack || e)); termina(1); });
process.on('unhandledRejection', e => { log('error: ' + (e && e.stack || e)); termina(1); });

try { await cdp('Target.closeTarget', { targetId }); } catch { }
process.stdout.write(resultado + '\n');
termina(rojos.length === 0 ? 0 : 1);
