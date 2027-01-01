import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, createServer as createViteServer, type ViteDevServer } from 'vite';
import solid from 'vite-plugin-solid';

import { launch, probe } from './mountChromium.ts';

export function hasChromium(): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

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

export interface MountHarnessResult {
  outcome: string;
  lastPhase: string;
  phases: PhaseMark[];
  viteErrors: string[];
  httpErrors: HttpErrorEntry[];
  browserLogs: unknown[];
  totalMs: number;
}

export interface MountHarnessOptions {
  evidenceDir?: string;
  escapeWhen?: { selector: string; expected: string };
  entrySource: string;
  title?: string;
  reportTimeoutMs?: number;
  rootHtml?: string;
  reducedMotion?: 'no-preference' | 'reduce';
}

const VIRTUAL_HTML = '/__brain_ui_test__.html';
const VIRTUAL_ENTRY = '/__brain_ui_test__.tsx';
const PHASE_ENDPOINT = '/__brain_ui_phase__';
const REPORT_ENDPOINT = '/__brain_ui_report__';

function buildHarnessHtml(title: string, rootHtml: string): string {
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
    <title>${title}</title>
  </head>
  <body>
    ${rootHtml}
    <pre id="test-result">RUNNING</pre>
    <script>
      (() => {
        const t0 = performance.now();
        let reported = false;
        const post = (url, body) =>
          fetch(url, { method: 'POST', body, keepalive: true }).catch(() => {});
        window.__brainPhase = (phase, detail = '') => {
          post('${PHASE_ENDPOINT}', JSON.stringify({
            phase,
            ms: Math.round(performance.now() - t0),
            detail: detail ? String(detail).slice(0, 300) : undefined,
          }));
        };
        window.__brainReport = async (outcome) => {
          if (reported) return;
          reported = true;
          const el = document.getElementById('test-result');
          if (el) el.textContent = outcome;
          await post('${REPORT_ENDPOINT}', outcome);
        };
        window.__brainFail = (kind, detail) => {
          const msg = 'FAIL [' + kind + ']: ' + String(detail || 'unknown');
          window.__brainPhase('error:' + kind, msg);
          void window.__brainReport(msg);
        };
        window.addEventListener('error', (ev) => {
          const detail = ev.error?.stack || ev.message || (ev.filename ? ev.filename + ':' + ev.lineno : 'window error');
          window.__brainFail('window_error', detail);
        });
        window.addEventListener('unhandledrejection', (ev) => {
          const r = ev.reason;
          const detail = r?.stack || r?.message || String(r);
          window.__brainFail('unhandledrejection', detail);
        });
        window.__brainPhase('html_parsed');
      })();
    </script>
    <script
      type="module"
      src="${VIRTUAL_ENTRY}"
      onerror="window.__brainFail && window.__brainFail('entry_script_load', 'Failed to load ${VIRTUAL_ENTRY}')"
    ></script>
  </body>
</html>`;
}

export function formatMountDiagnostics(result: MountHarnessResult): string {
  const phaseSummary = result.phases
    .map(p => `${p.phase}@${p.ms}ms${p.detail ? `(${p.detail})` : ''}`)
    .join(' -> ');
  const parts = [
    `outcome=${result.outcome}`,
    `totalMs=${result.totalMs}`,
    `lastPhase=${result.lastPhase}`,
    `phases=[${phaseSummary}]`,
  ];
  if (result.httpErrors.length) {
    parts.push(`httpErrors=${JSON.stringify(result.httpErrors.slice(0, 10))}`);
  }
  if (result.viteErrors.length) {
    parts.push(`viteErrors=${JSON.stringify(result.viteErrors.slice(0, 10))}`);
  }
  const interestingLogs = result.browserLogs.filter((entry: any) => {
    if (!entry || typeof entry !== 'object') return false;
    if (entry.kind === 'exception' || entry.kind === 'network-failed' || entry.kind === 'dialog') return true;
    if (entry.kind === 'console' && (entry.level === 'error' || entry.level === 'warning')) return true;
    if (entry.kind === 'response' && Number(entry.status) >= 400) return true;
    return false;
  });
  if (interestingLogs.length) {
    // Resumen completo agrupado: los 15 primeros no bastan cuando hay ráfagas de fallos de red.
    const counts = new Map<string, number>();
    for (const entry of interestingLogs as any[]) {
      const key = [entry.kind, entry.target, entry.error, entry.resource, entry.blockedReason, entry.blockedOrigin, entry.blockedScheme, entry.level, entry.status]
        .filter(v => v !== undefined && v !== '').join('/');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    parts.push(`browserErrorCounts=${JSON.stringify(Object.fromEntries(counts))}`);
    // Primero lo de la página navegada: el ruido de otros targets del navegador no debe tapar su fallo.
    const pageFirst = [...interestingLogs].sort((x: any, y: any) => Number(x?.target === 'other') - Number(y?.target === 'other'));
    parts.push(`browserErrors=${JSON.stringify(pageFirst.slice(0, 15))}`);
  }
  return parts.join(' | ');
}

export async function runBrainMountHarness(options: MountHarnessOptions): Promise<MountHarnessResult> {
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  const reportTimeoutMs = options.reportTimeoutMs ?? 12_000;
  const html = buildHarnessHtml(
    options.title ?? 'Brain UI Mount Harness',
    options.rootHtml ?? '<div id="root" style="width:1000px;height:700px;position:relative"></div>',
  );

  const phases: PhaseMark[] = [];
  const viteErrors: string[] = [];
  const httpErrors: HttpErrorEntry[] = [];
  let browserLogs: unknown[] = [];
  let lastPhase = 'init';
  let report = 'NO_REPORT';
  let reportSettled = false;
  let reportResolve!: (value: string) => void;
  const reportDone = new Promise<string>(resolve => {
    reportResolve = resolve;
  });

  const markPhase = (phase: string, detail?: string) => {
    lastPhase = phase;
    phases.push({ phase, ms: elapsed(), ...(detail ? { detail } : {}) });
  };

  const settleReport = (value: string) => {
    if (reportSettled) return;
    reportSettled = true;
    report = value;
    reportResolve(value);
  };

  const cacheDir = await mkdtemp(join(tmpdir(), 'filigranas-vite-brain-'));
  const baseLogger = createLogger('silent');
  const customLogger = {
    ...baseLogger,
    warn(msg: string) {
      viteErrors.push(`warn: ${msg}`);
    },
    warnOnce(msg: string) {
      viteErrors.push(`warn: ${msg}`);
    },
    error(msg: string) {
      viteErrors.push(`error: ${msg}`);
    },
  };

  let server: ViteDevServer | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  try {
    markPhase('vite_create_start');
    server = await createViteServer({
      configFile: false,
      root: process.cwd(),
      cacheDir,
      customLogger,
      // Todas las dependencias del grafo de Brain (solid-js, @tauri-apps/api, monaco diff ESM)
      // son ESM nativo; desactivar optimizeDeps evita re-empaquetado en vuelo (504 Outdated Optimize Dep)
      // y contención de disco cuando pnpm test corre varios arneses en paralelo.
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [
        solid(),
        {
          name: 'brain-ui-mount-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              const reqStarted = performance.now();
              const url = req.url ?? '';
              res.on('finish', () => {
                if (res.statusCode >= 400) {
                  httpErrors.push({
                    url,
                    status: res.statusCode,
                    ms: Math.round(performance.now() - reqStarted),
                  });
                }
              });
              if (url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(html);
                return;
              }
              if (url === PHASE_ENDPOINT && req.method === 'POST') {
                let body = '';
                req.on('data', chunk => { body += chunk; });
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
              if (url === REPORT_ENDPOINT && req.method === 'POST') {
                let body = '';
                req.on('data', chunk => { body += chunk; });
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
          resolveId(id) {
            if (id === VIRTUAL_ENTRY) return VIRTUAL_ENTRY;
            return null;
          },
          load(id) {
            if (id === VIRTUAL_ENTRY) return options.entrySource;
            return null;
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    });
    markPhase('vite_created');

    await server.listen();
    const addr = server.httpServer?.address();
    if (!addr || typeof addr !== 'object') {
      throw new Error('Vite server did not expose a loopback TCP address');
    }
    const origin = `http://127.0.0.1:${addr.port}`;
    markPhase('vite_listening', origin);

    browser = await launch({
      origins: [origin],
      headless: true,
      evidenceDir: options.evidenceDir,
      reducedMotion: options.reducedMotion,
    });
    markPhase('cookie_store_ready', `${browser.cookieStoreMs}ms`);
    // El motor real (Chrome o Edge según plataforma) forma parte del diagnóstico.
    const engine = await browser.health().then((h: { product?: string }) => h.product ?? 'unknown', () => 'unknown');
    markPhase('browser_launched', engine);

    await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + VIRTUAL_HTML } });
    markPhase('navigate_done');
    let sequence = 2;
    if (options.escapeWhen) {
      const { selector, expected } = options.escapeWhen;
      const ready = await browser.command({ sequence: sequence++, action: { kind: 'waitText', selector, expected } });
      if (ready.status !== 'observed') throw new Error('El diálogo no está listo para recibir Escape');
      const escape = await browser.command({ sequence: sequence++, action: { kind: 'key', key: 'Escape' } });
      if (escape.status !== 'observed') throw new Error('No se pudo enviar Escape');
    }

    const outcome = await Promise.race([
      reportDone,
      new Promise<string>((_, rej) => {
        timer = setTimeout(() => {
          timedOut = true;
          rej(new Error(`Timeout esperando resultado de Brain.tsx tras ${reportTimeoutMs}ms (último: ${report}, fase: ${lastPhase})`));
        }, reportTimeoutMs);
        timer.unref?.();
      }),
    ]);

    if (outcome !== 'PASS') {
      browserLogs = await collectBrowserLogs(browser);
    } else if (options.evidenceDir) {
      const capture = await browser.command({ sequence, action: { kind: 'capture' } });
      if (capture.status !== 'observed') throw new Error('No se pudo capturar el montaje');
      console.info(capture.observation.artifact);
    }

    return {
      outcome,
      lastPhase,
      phases,
      viteErrors,
      httpErrors,
      browserLogs,
      totalMs: elapsed(),
    };
  } catch (err) {
    if (browser) {
      browserLogs = await collectBrowserLogs(browser);
    }
    const cookieStoreMs = err && typeof err === 'object' && 'cookieStoreMs' in err ? Number(err.cookieStoreMs) : NaN;
    if (Number.isFinite(cookieStoreMs) && !phases.some(p => p.phase.startsWith('cookie_store_'))) {
      markPhase('cookie_store_failed', `${cookieStoreMs}ms`);
    }
    const result: MountHarnessResult = {
      outcome: timedOut ? `TIMEOUT (${report})` : `HARNESS_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      lastPhase,
      phases,
      viteErrors,
      httpErrors,
      browserLogs,
      totalMs: elapsed(),
    };
    const wrapped = new Error(`${err instanceof Error ? err.message : String(err)}\nDiag: ${formatMountDiagnostics(result)}`);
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
    await rm(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

async function collectBrowserLogs(browser: Awaited<ReturnType<typeof launch>>): Promise<unknown[]> {
  let logTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      browser.command({ sequence: 2, action: { kind: 'logs' } }),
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
