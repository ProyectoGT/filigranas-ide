import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { build, loadConfigFromFile } from 'vite';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';

async function loadViteBuildTarget(platform: 'windows' | 'macos'): Promise<string | string[]> {
  const prev = process.env.TAURI_ENV_PLATFORM;
  try {
    if (platform === 'windows') process.env.TAURI_ENV_PLATFORM = 'windows';
    else delete process.env.TAURI_ENV_PLATFORM;
    const loaded = await loadConfigFromFile(
      { command: 'build', mode: 'production' },
      resolve(process.cwd(), 'vite.config.ts'),
    );
    const target = loaded?.config.build?.target;
    assert.ok(target && target !== false, `vite.config.ts no definió build.target para ${platform}`);
    return target;
  } finally {
    if (prev === undefined) delete process.env.TAURI_ENV_PLATFORM;
    else process.env.TAURI_ENV_PLATFORM = prev;
  }
}

async function compileStylesCss(target: string | string[], archivo = 'src/next3/styles.css'): Promise<string> {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      target,
      minify: true,
      rollupOptions: {
        input: resolve(process.cwd(), archivo),
      },
    },
  });
  const outputs = Array.isArray(out) ? out : [out];
  for (const item of outputs) {
    if (!('output' in item)) continue;
    for (const chunk of item.output) {
      if (chunk.type === 'asset' && chunk.fileName.endsWith('.css') && typeof chunk.source === 'string') {
        return chunk.source;
      }
    }
  }
  throw new Error(`No se generó CSS compilado para target=${JSON.stringify(target)}`);
}

function extractRule(css: string, selector: string): string {
  const token = `${selector}{`;
  const start = css.indexOf(token);
  assert.notEqual(start, -1, `No se encontró la regla ${selector} en el CSS compilado`);
  const end = css.indexOf('}', start);
  assert.notEqual(end, -1, `Regla ${selector} sin cierre`);
  return css.slice(start, end + 1);
}

// Criterio vigente (#388, #311): paneles opacos. Lo que hay detrás no se transparenta ni se desenfoca.
for (const selector of ['.glass', '.dropdown']) {
  test(`el CSS compilado de ${selector} es opaco en los objetivos de vite.config.ts`, async () => {
    for (const platform of ['windows', 'macos'] as const) {
      const target = await loadViteBuildTarget(platform);
      const rule = extractRule(await compileStylesCss(target), selector);
      assert.doesNotMatch(rule, /backdrop-filter:(?!none)/, `target ${platform} (${JSON.stringify(target)}) desenfoca el fondo en ${selector}: ${rule}`);
      assert.match(rule, /background(?:-color)?:/, `target ${platform}: ${selector} declara fondo propio: ${rule}`);
    }
  });
}

test('Quick Run pinta un panel opaco en Chromium con el CSS compilado para Windows', {
  skip: !hasChromium(),
  timeout: 60_000,
}, async () => {
  const winTarget = await loadViteBuildTarget('windows');
  const winCss = await compileStylesCss(winTarget);
  const entry = `
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string) => cmd === 'services_list'
    ? [{ id: 'dev', name: 'dev', command: 'npm run dev', port: 4719, state: 'running', pid: 4242, exitCode: null, logs: null, run: 'r1', portOpen: true }]
    : [],
};
// Claro y oscuro: fondo sin canal alfa, sin desenfoque y sin opacidad en el propio panel.
function opacidad(el: HTMLElement): string[] {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const malos: string[] = [];
  for (const [theme, fil] of [['light', 'claro'], ['dark', 'noche']]) {
    document.documentElement.dataset.theme = theme;
    for (const x of [document.documentElement, document.body]) x.dataset.fil = fil;
    const cs = getComputedStyle(el);
    c.clearRect(0, 0, 1, 1); c.fillStyle = 'rgba(0,0,0,0)'; c.fillStyle = cs.backgroundColor; c.fillRect(0, 0, 1, 1);
    const alfa = c.getImageData(0, 0, 1, 1).data[3];
    if (alfa !== 255) malos.push(fil + ': fondo ' + cs.backgroundColor);
    if (cs.backdropFilter && cs.backdropFilter !== 'none') malos.push(fil + ': backdrop ' + cs.backdropFilter);
  }
  return malos;
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < t) { if (fn()) return; await wait(20); }
  throw new Error('Timeout: ' + m);
}
(async () => {
  try {
    const [{ render }, { appActions }, { QuickRun }] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/ui/QuickRun.tsx'),
    ]);
    for (const el of [...document.querySelectorAll('style[data-vite-dev-id], link[rel="stylesheet"]')]) el.remove();
    const st = document.createElement('style');
    st.textContent = await fetch('/__win_css__').then(r => r.text());
    document.head.appendChild(st);
    await appActions.selectProject('/tmp/quick-run');
    const root = document.getElementById('root')!;
    render(() => <header class="top"><QuickRun /></header>, root);
    await until(() => !!root.querySelector('.qr-run'), 'Quick Run montado');
    root.querySelector('.qr-run')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await until(() => !!root.querySelector('.qr-pop'), 'panel abierto');
    const pop = root.querySelector('.qr-pop') as HTMLElement;
    const malos = opacidad(pop);
    await (window as any).__quickRunReport(malos.length ? 'FAIL ' + malos.join(' · ') : 'PASS');
  } catch (e: any) {
    await (window as any).__quickRunReport('FAIL ' + (e?.stack || e));
  }
})();
`;
  const { report } = await runHarness({
    pages: {
      '/glass.html': page('/entry.tsx', '<div id="root"></div>'),
      '/__win_css__': winCss,
    },
    modules: { '/entry.tsx': entry },
    start: '/glass.html',
    timeoutMs: 45_000,
  });
  assert.ok(report === 'PASS', report);
});

test('el menú flotante de la barra lateral pinta un panel opaco en Chromium con el CSS compilado para Windows', {
  skip: !hasChromium(),
  timeout: 60_000,
}, async () => {
  const winTarget = await loadViteBuildTarget('windows');
  const winCss = await compileStylesCss(winTarget, 'src/next3/hilos.css') + await compileStylesCss(winTarget);
  const entry = `
// Claro y oscuro: fondo sin canal alfa, sin desenfoque y sin opacidad en el propio panel.
function opacidad(el: HTMLElement): string[] {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const malos: string[] = [];
  for (const [theme, fil] of [['light', 'claro'], ['dark', 'noche']]) {
    document.documentElement.dataset.theme = theme;
    for (const x of [document.documentElement, document.body]) x.dataset.fil = fil;
    const cs = getComputedStyle(el);
    c.clearRect(0, 0, 1, 1); c.fillStyle = 'rgba(0,0,0,0)'; c.fillStyle = cs.backgroundColor; c.fillRect(0, 0, 1, 1);
    const alfa = c.getImageData(0, 0, 1, 1).data[3];
    if (alfa !== 255) malos.push(fil + ': fondo ' + cs.backgroundColor);
    if (cs.backdropFilter && cs.backdropFilter !== 'none') malos.push(fil + ': backdrop ' + cs.backdropFilter);
  }
  return malos;
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < t) { if (fn()) return; await wait(20); }
  throw new Error('Timeout: ' + m);
}
(async () => {
  try {
    const [{ render }, { Sidebar }, { MenuFlotante }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/views/Sidebar.tsx'),
      import('/src/next3/ui/Menu.tsx'),
    ]);
    for (const el of [...document.querySelectorAll('style[data-vite-dev-id], link[rel="stylesheet"]')]) el.remove();
    const st = document.createElement('style');
    st.textContent = await fetch('/__win_css__').then(r => r.text());
    document.head.appendChild(st);
    const app: any = {
      real: false,
      w: {
        projects: [
          { id: 'fil', name: 'Filigranas', path: '~/proyectos/filigranas', branch: 'main', seed: 12, hue: 210, status: '', next: '', progress: 0 },
          { id: 'bit', name: 'Bitacora', path: '~/proyectos/bitacora', branch: 'main', seed: 44, hue: 140, status: '', next: '', progress: 0 },
        ],
        sessions: [
          { id: 's1', projectId: 'fil', title: 'Revisar estilos compilados', agent: 'Pep', model: 'sonnet', state: 'idle', updatedAt: Date.now() },
        ],
      },
      sideW: () => 264,
      setSideW: () => {},
      home: () => false,
      goHome: () => {},
      projectId: () => 'fil',
      project: () => app.w.projects[0],
      setProject: () => {},
      sessionId: () => 's1',
      openSession: () => {},
      tool: () => null,
      openTool: () => {},
      theme: () => 'claro',
      setTheme: () => {},
      attention: () => [],
      children: () => [],
      toast: () => {},
      setW: () => {},
    };
    const root = document.getElementById('root')!;
    render(() => <><Sidebar app={app} /><MenuFlotante /></>, root);
    await until(() => !!root.querySelector('button[aria-label="Nuevo o importar proyecto"]'), 'Sidebar montado');
    (root.querySelector('button[aria-label="Nuevo o importar proyecto"]') as HTMLButtonElement).click();
    await until(() => !!document.querySelector('.menu-f'), 'menú abierto');
    const dd = document.querySelector('.menu-f') as HTMLElement;
    const malos = opacidad(dd);
    await (window as any).__quickRunReport(malos.length ? 'FAIL ' + malos.join(' · ') : 'PASS');
  } catch (e: any) {
    await (window as any).__quickRunReport('FAIL ' + (e?.stack || e));
  }
})();
`;
  const { report } = await runHarness({
    pages: {
      '/dropdown.html': page('/entry.tsx', '<div id="root"></div>'),
      '/__win_css__': winCss,
    },
    modules: { '/entry.tsx': entry },
    start: '/dropdown.html',
    timeoutMs: 45_000,
  });
  assert.ok(report === 'PASS', report);
});
