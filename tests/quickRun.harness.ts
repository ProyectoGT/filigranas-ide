// Arnés Vite + Chromium headless para Quick Run, con el patrón de #210: caché Vite única por arnés,
// sin optimizeDeps en vuelo y Chromium sin ventana. Sirve páginas virtuales y recoge un informe.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createViteServer } from 'vite';
import solid from 'vite-plugin-solid';

const { launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

export function hasChromium(): boolean {
  try { probe(); return true; } catch { return false; }
}

export const REPORT = '/__quick_run_report__';

export type Harness = {
  /** Páginas HTML servidas por ruta exacta. */
  pages: Record<string, string>;
  /** Módulos TSX virtuales por ruta. */
  modules: Record<string, string>;
  /** Página que se abre primero. */
  start: string;
  /** Captura PNG tras el informe; devuelve sus bytes. */
  capture?: boolean;
  timeoutMs?: number;
};

export async function runHarness(h: Harness): Promise<{ report: string; png: Buffer | null }> {
  const cacheDir = await mkdtemp(join(tmpdir(), 'filigranas-vite-quickrun-'));
  const evidenceDir = await mkdtemp(join(tmpdir(), 'filigranas-quickrun-shot-'));
  let resolveReport!: (v: string) => void;
  const done = new Promise<string>(r => { resolveReport = r; });
  const server = await createViteServer({
    configFile: false, root: process.cwd(), logLevel: 'silent', cacheDir,
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [solid(), {
      name: 'quick-run-harness',
      configureServer(srv) {
        srv.middlewares.use((req, res, next) => {
          const path = (req.url ?? '').split('?')[0];
          if (h.pages[path]) { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(h.pages[path]); return; }
          if (path === REPORT && req.method === 'POST') {
            let body = ''; req.on('data', c => { body += c; }); req.on('end', () => { resolveReport(body); res.writeHead(200).end('ok'); }); return;
          }
          next();
        });
      },
      resolveId: id => (h.modules[id] !== undefined ? id : null),
      load: id => h.modules[id] ?? null,
    }],
    server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null, hmr: false },
  });
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await server.listen();
    const addr = server.httpServer?.address();
    if (!addr || typeof addr !== 'object') throw new Error('Vite sin dirección');
    const origin = `http://127.0.0.1:${addr.port}`;
    browser = await launch({ origins: [origin], headless: true, evidenceDir });
    let seq = 0;
    await browser.command({ sequence: ++seq, action: { kind: 'navigate', url: origin + h.start } });
    const report = await Promise.race([done, new Promise<string>((_, rej) => { timer = setTimeout(() => rej(new Error('Timeout esperando el informe del arnés')), h.timeoutMs ?? 20_000); timer.unref?.(); })]);
    let png: Buffer | null = null;
    if (h.capture) {
      const r = await browser.command({ sequence: ++seq, action: { kind: 'capture' } });
      png = await readFile(join(evidenceDir, r.observation?.artifact ?? r.artifact));
    }
    return { report, png };
  } finally {
    clearTimeout(timer);
    await browser?.close();
    await server.close();
    // Windows puede retener ficheros unos instantes tras cerrar Chromium y Vite.
    await rm(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    await rm(evidenceDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

/** Página con #root y el módulo de entrada; `body` permite envolver el root. */
export const page = (entry: string, body = '<div id="root"></div>') => `<!doctype html><html lang="es"><head><meta charset="utf-8" /><link rel="icon" href="data:," /><title>Quick Run</title></head>
<body>${body}<pre id="test-result">RUNNING</pre>
<script>addEventListener('error', e => fetch('${REPORT}', { method: 'POST', body: 'FAIL [window]: ' + (e.error?.stack || e.message) }));
addEventListener('unhandledrejection', e => fetch('${REPORT}', { method: 'POST', body: 'FAIL [rejection]: ' + (e.reason?.stack || e.reason) }));</script>
<script type="module" src="${entry}"></script></body></html>`;
