// Arnés Vite + Chromium headless para Quick Run, con el patrón de #210: caché Vite única por arnés,
// sin optimizeDeps en vuelo, diagnóstico estructurado por fases/consola/HTTP y Chromium sin ventana.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, createServer as createViteServer, type ViteDevServer } from 'vite';
import solid from 'vite-plugin-solid';

const { launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

export function hasChromium(): boolean {
  try { probe(); return true; } catch { return false; }
}

export const REPORT = '/__quick_run_report__';
export const PHASE = '/__quick_run_phase__';

export interface PhaseMark {
  phase: string;
  ms: number;
  detail?: string;
}

export interface HttpErrorEntry {
  url: string;
  status: number;
  ms: number;
}

export interface QuickRunDiagnostics {
  outcome: string;
  lastPhase: string;
  phases: PhaseMark[];
  viteErrors: string[];
  httpErrors: HttpErrorEntry[];
  browserLogs: unknown[];
  totalMs: number;
}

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

function formatQuickRunDiagnostics(diag: QuickRunDiagnostics): string {
  const phaseSummary = diag.phases
    .map(p => `${p.phase}@${p.ms}ms${p.detail ? `(${p.detail})` : ''}`)
    .join(' -> ');
  const parts = [
    `outcome=${diag.outcome}`,
    `totalMs=${diag.totalMs}`,
    `lastPhase=${diag.lastPhase}`,
    `phases=[${phaseSummary}]`,
  ];
  if (diag.httpErrors.length) {
    parts.push(`httpErrors=${JSON.stringify(diag.httpErrors.slice(0, 10))}`);
  }
  if (diag.viteErrors.length) {
    parts.push(`viteErrors=${JSON.stringify(diag.viteErrors.slice(0, 10))}`);
  }
  const interestingLogs = diag.browserLogs.filter((entry: any) => {
    if (!entry || typeof entry !== 'object') return false;
    if (entry.kind === 'exception' || entry.kind === 'network-failed' || entry.kind === 'dialog') return true;
    if (entry.kind === 'console' && (entry.level === 'error' || entry.level === 'warning')) return true;
    if (entry.kind === 'response' && Number(entry.status) >= 400) return true;
    return false;
  });
  if (interestingLogs.length) {
    parts.push(`browserErrors=${JSON.stringify(interestingLogs.slice(0, 15))}`);
  }
  return parts.join(' | ');
}

async function collectBrowserLogs(
  browser: Awaited<ReturnType<typeof launch>>,
  sequence: number,
): Promise<unknown[]> {
  let logTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      browser.command({ sequence, action: { kind: 'logs' } }),
      new Promise<null>(resolve => {
        logTimer = setTimeout(() => resolve(null), 1500);
        logTimer.unref?.();
      }),
    ]);
    return Array.isArray(res?.observation?.logs) ? res.observation.logs : [];
  } catch {
    return [];
  } finally {
    clearTimeout(logTimer);
  }
}

export async function runHarness(h: Harness): Promise<{ report: string; png: Buffer | null }> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const timeoutMs = h.timeoutMs ?? 45_000;

  const phases: PhaseMark[] = [];
  const viteErrors: string[] = [];
  const httpErrors: HttpErrorEntry[] = [];
  let browserLogs: unknown[] = [];
  let lastPhase = 'init';
  let lastReport = 'NO_REPORT';
  let reportSettled = false;
  let timedOut = false;

  const markPhase = (phase: string, detail?: string) => {
    lastPhase = phase;
    phases.push({ phase, ms: elapsed(), ...(detail ? { detail } : {}) });
  };

  let resolveReport!: (v: string) => void;
  const done = new Promise<string>(r => { resolveReport = r; });
  const settleReport = (v: string) => {
    if (reportSettled) return;
    reportSettled = true;
    lastReport = v;
    resolveReport(v);
  };

  const cacheDir = await mkdtemp(join(tmpdir(), 'filigranas-vite-quickrun-'));
  const evidenceDir = await mkdtemp(join(tmpdir(), 'filigranas-quickrun-shot-'));
  const baseLogger = createLogger('silent');
  const customLogger = {
    ...baseLogger,
    warn(msg: string) { viteErrors.push(`warn: ${msg}`); },
    warnOnce(msg: string) { viteErrors.push(`warn: ${msg}`); },
    error(msg: string) { viteErrors.push(`error: ${msg}`); },
  };

  let server: ViteDevServer | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  try {
    markPhase('vite_create_start');
    server = await createViteServer({
      configFile: false,
      root: process.cwd(),
      cacheDir,
      customLogger,
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [solid(), {
        name: 'quick-run-harness',
        configureServer(srv) {
          srv.middlewares.use((req, res, next) => {
            const reqStarted = performance.now();
            const rawUrl = req.url ?? '';
            const path = rawUrl.split('?')[0];
            res.on('finish', () => {
              if (res.statusCode >= 400) {
                httpErrors.push({
                  url: rawUrl,
                  status: res.statusCode,
                  ms: Math.round(performance.now() - reqStarted),
                });
              }
            });
            if (h.pages[path]) {
              res.setHeader('content-type', 'text/html; charset=utf-8');
              res.end(h.pages[path]);
              return;
            }
            if (path === PHASE && req.method === 'POST') {
              let body = '';
              req.on('data', c => { body += c; });
              req.on('end', () => {
                try {
                  const parsed = JSON.parse(body) as { phase?: string; detail?: string };
                  if (parsed.phase) markPhase(`page:${parsed.phase}`, parsed.detail);
                } catch {
                  markPhase('page:phase_parse_error');
                }
                res.writeHead(200).end('ok');
              });
              return;
            }
            if (path === REPORT && req.method === 'POST') {
              let body = '';
              req.on('data', c => { body += c; });
              req.on('end', () => {
                markPhase('report_received', body === 'PASS' ? 'PASS' : body.slice(0, 160));
                settleReport(body);
                res.writeHead(200).end('ok');
              });
              return;
            }
            next();
          });
        },
        resolveId: id => (h.modules[id] !== undefined ? id : null),
        load: id => h.modules[id] ?? null,
      }],
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null, hmr: false },
    });
    markPhase('vite_created');

    await server.listen();
    const addr = server.httpServer?.address();
    if (!addr || typeof addr !== 'object') throw new Error('Vite sin dirección');
    const origin = `http://127.0.0.1:${addr.port}`;
    markPhase('vite_listening', origin);

    browser = await launch({ origins: [origin], headless: true, evidenceDir });
    markPhase('browser_launched');

    await browser.command({ sequence: ++seq, action: { kind: 'navigate', url: origin + h.start } });
    markPhase('navigate_done', h.start);

    const report = await Promise.race([
      done,
      new Promise<string>((_, rej) => {
        timer = setTimeout(() => {
          timedOut = true;
          rej(new Error(`Timeout esperando el informe del arnés tras ${timeoutMs}ms (último: ${lastReport}, fase: ${lastPhase})`));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);

    let png: Buffer | null = null;
    if (h.capture) {
      markPhase('capture_start');
      const r = await browser.command({ sequence: ++seq, action: { kind: 'capture' } });
      png = await readFile(join(evidenceDir, r.observation?.artifact ?? r.artifact));
      markPhase('capture_done');
    }
    return { report, png };
  } catch (err) {
    if (browser) {
      browserLogs = await collectBrowserLogs(browser, ++seq);
    }
    const diag: QuickRunDiagnostics = {
      outcome: timedOut ? `TIMEOUT (${lastReport})` : `HARNESS_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      lastPhase,
      phases,
      viteErrors,
      httpErrors,
      browserLogs,
      totalMs: elapsed(),
    };
    const wrapped = new Error(`${err instanceof Error ? err.message : String(err)}\nDiag: ${formatQuickRunDiagnostics(diag)}`);
    (wrapped as Error & { cause?: unknown }).cause = err;
    throw wrapped;
  } finally {
    clearTimeout(timer);
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (server) {
      await server.close().catch(() => {});
    }
    // Windows puede retener ficheros unos instantes tras cerrar Chromium y Vite.
    await rm(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    await rm(evidenceDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

/** Página con #root y el módulo de entrada; `body` permite envolver el root. */
export const page = (entry: string, body = '<div id="root"></div>') => `<!doctype html><html lang="es"><head><meta charset="utf-8" /><link rel="icon" href="data:," /><title>Quick Run</title></head>
<body>${body}<pre id="test-result">RUNNING</pre>
<script>(() => {
  const t0 = performance.now();
  const post = (url, body) => fetch(url, { method: 'POST', body, keepalive: true }).catch(() => {});
  window.__quickRunPhase = (phase, detail = '') => {
    post('${PHASE}', JSON.stringify({
      phase,
      ms: Math.round(performance.now() - t0),
      detail: detail ? String(detail).slice(0, 300) : undefined,
    }));
  };
  window.__quickRunFail = (kind, detail) => {
    const msg = 'FAIL [' + kind + ']: ' + String(detail || 'unknown');
    window.__quickRunPhase('error:' + kind, msg);
    post('${REPORT}', msg);
  };
  addEventListener('error', e => window.__quickRunFail('window', e.error?.stack || e.message || (e.filename ? e.filename + ':' + e.lineno : 'window error')));
  addEventListener('unhandledrejection', e => window.__quickRunFail('rejection', e.reason?.stack || e.reason));
  window.__quickRunPhase('html_parsed');
})();</script>
<script type="module" src="${entry}" onerror="window.__quickRunFail && window.__quickRunFail('entry_script_load', 'Failed to load ${entry}')"></script></body></html>`;
