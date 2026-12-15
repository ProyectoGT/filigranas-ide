import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// UX-34 / UX-43 / CA-05: monta Ajustes → Preferencias real (createApp + RealBackend + appActions) en
// Chromium headless con los estilos de producción. Cuatro cargas reales de la página (location.reload)
// encadenadas por sessionStorage: migración de `codex`, cambio entre los tres temas, persistencia,
// fallback ante un valor desconocido sin perder otras preferencias y migración de `amoled` heredado (v0).
const HARNESS_TSX = `
const KEY = 'filigranas.ui.v1';
const STEP = 'tema-negro.step';
const MEASURE = 'tema-negro.medidas';

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string) => {
    switch (cmd) {
      case 'get_workspace':
        return { hostId: 'h', root: '/p', groups: [], projects: [{ projectId: 'alfa', name: 'Alfa', path: '/p/alfa', groupId: null, archived: false }] };
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'session_list': case 'recent_sessions': case 'home_summary': case 'home_activity': case 'git_log': case 'list_dir':
      case 'services_list': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'inbox_list':
      case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links': case 'coolify_links_list':
      case 'session_history': case 'provider_health':
        return [];
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return; await wait(20); }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');

// Contraste WCAG 2.x sobre colores ya resueltos por el navegador (rgb/rgba).
const rgb = (css: string) => { const m = css.match(/[\\d.]+/g)!.map(Number); return [m[0], m[1], m[2]]; };
const lum = (css: string) => {
  const [r, g, b] = rgb(css).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

(async () => {
  try {
    const step = Number(sessionStorage.getItem(STEP) ?? '0');
    reportPhase('entry_started', 'step ' + step);
    if (step === 0) {
      // Preferencia heredada del antiguo «Tema Codex» guardada con un valor que el esquema v1 no acepta.
      localStorage.clear();
      localStorage.setItem(KEY, JSON.stringify({ version: 1, theme: 'codex', calma: false, drafts: { s1: 'borrador vivo' } }));
      localStorage.setItem('fn3.theme', JSON.stringify('codex'));
      sessionStorage.setItem(STEP, '1');
    }
    await import('/src/next3/styles.css');
    await import('/src/next3/patches/after.css');
    const [{ render }, { appState, appActions }, { RealBackend }, { createApp }, { Ajustes }, types] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Tools.tsx'),
      import('/src/next3/types.ts'),
    ]);
    const html = document.documentElement;
    const cs = (el: Element, prop: string) => getComputedStyle(el).getPropertyValue(prop).trim();

    await appActions.loadWorkspace();
    const app = createApp(new RealBackend());
    await app.boot();
    app.setModes('settings', 'preferencias');
    const root = document.getElementById('root')!;
    render(() => <Ajustes app={app} />, root);
    const cards = () => [...root.querySelectorAll('.themes .theme-card')] as HTMLButtonElement[];
    const card = (id: string) => root.querySelector('.theme-card[data-theme-id="' + id + '"]') as HTMLButtonElement;
    const active = () => cards().filter(c => c.classList.contains('on')).map(c => c.dataset.themeId).join();
    await waitUntil(() => cards().length === 3, 'tres tarjetas de tema montadas');
    reportPhase('mounted', 'step ' + step + ' fil=' + html.dataset.fil);

    if (step === 0 || step === 1) {
      // 1. Migración: «codex» heredado se abre como Negro intenso sin perder borradores.
      assert(appState.theme === 'amoled', 'codex heredado → amoled (es ' + appState.theme + ')');
      assert(html.dataset.fil === 'negro', 'data-fil negro (es ' + html.dataset.fil + ')');
      assert(app.theme() === 'negro', 'Next ve negro (es ' + app.theme() + ')');
      assert(active() === 'negro', 'tarjeta activa negro (es ' + active() + ')');
      assert(appState.drafts.s1 === 'borrador vivo', 'el borrador heredado se conserva');
      assert(types.toThemeId('codex') === 'negro' && types.toThemeId('amoled') === 'negro' && types.toThemeId('light') === 'claro'
        && types.toThemeId('dark') === 'noche' && types.toThemeId('turquesa') === 'claro' && types.toThemeId(null, 'noche') === 'noche', 'toThemeId mapea heredados y cae al fallback');

      // 2. Tres tarjetas con nombres del contrato y ninguna otra vía de tema en Preferencias.
      assert(cards().map(c => c.querySelector('b')!.textContent).join('|') === 'Claro|Noche|Negro intenso', 'nombres: ' + cards().map(c => c.querySelector('b')!.textContent).join('|'));
      assert(!/Tema Codex/i.test(root.textContent ?? ''), 'no queda el toggle «Tema Codex» en Preferencias');
      assert(!/AMOLED/.test(root.textContent ?? ''), 'no queda la descripción AMOLED del toggle duplicado');

      // 3. Cambio real desde Ajustes, con DOM, núcleo, Next, Monaco y localStorage coherentes.
      const expect: Record<string, [string, string, string]> = { claro: ['light', 'claro', 'light'], noche: ['dark', 'noche', 'dark'], negro: ['amoled', 'negro', 'dark'] };
      for (const id of ['claro', 'noche', 'negro']) {
        card(id).click();
        const [core, fil, scheme] = expect[id];
        await waitUntil(() => appState.theme === core && html.dataset.fil === fil && app.theme() === id && active() === id, 'cambio a ' + id + ' (' + appState.theme + '/' + html.dataset.fil + '/' + active() + ')');
        assert(stored().theme === core, 'persistido ' + core + ' (es ' + stored().theme + ')');
        assert(cs(html, 'color-scheme') === scheme, id + ' color-scheme ' + scheme + ' (es ' + cs(html, 'color-scheme') + ')');
        assert(card(id).getAttribute('aria-pressed') === 'true', id + ' aria-pressed');
      }

      // 4. Contraste medido sobre colores resueltos en [data-fil=negro].
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      const color = (v: string) => { probe.style.color = 'var(' + v + ')'; return getComputedStyle(probe).color; };
      const bg = getComputedStyle(document.body).backgroundColor;
      const raise = color('--raise'), ink = color('--ink'), ink2 = color('--ink2'), ink3 = color('--ink3'), bad = color('--bad'), warn = color('--warn'), ok = color('--ok');
      assert(bg === 'rgb(0, 0, 0)', 'fondo negro intenso neutro (es ' + bg + ')');
      const m = {
        ink_bg: ratio(ink, bg), ink2_bg: ratio(ink2, bg), ink3_bg: ratio(ink3, bg), ink_raise: ratio(ink, raise), ink3_raise: ratio(ink3, raise),
        bad_bg: ratio(bad, bg), warn_bg: ratio(warn, bg), ok_bg: ratio(ok, bg),
      };
      for (const [k, v] of Object.entries(m)) assert(v >= (k.startsWith('ink_') ? 7 : 4.5), 'contraste ' + k + ' = ' + v.toFixed(2));

      // 5. El color dinámico del proyecto (--h) no alcanza a los semánticos.
      const glyph = document.createElement('div');
      glyph.style.setProperty('--h', '0');
      glyph.style.color = 'hsl(var(--h) var(--g-sat) var(--g-lit))';
      const sem = document.createElement('span');
      sem.style.color = 'var(--bad)';
      glyph.appendChild(sem);
      document.body.appendChild(glyph);
      const sample = () => [getComputedStyle(glyph).color, getComputedStyle(sem).color, color('--bad'), color('--warn'), color('--ok')];
      const at0 = sample();
      for (const target of [glyph, html]) target.style.setProperty('--h', '210');
      const at210 = sample();
      assert(at0[0] !== at210[0], 'el color del proyecto sí sigue a --h (' + at0[0] + ' → ' + at210[0] + ')');
      assert(at0.slice(1).join() === at210.slice(1).join(), '--bad/--warn/--ok invariantes al cambiar --h: ' + at0.slice(1) + ' vs ' + at210.slice(1));
      assert(at0[1] === bad, 'un error dentro del proyecto usa --bad, no el hue del proyecto');
      html.style.removeProperty('--h');
      sessionStorage.setItem(MEASURE, JSON.stringify({ ...m, bg, ink, ink3, bad }));
      reportPhase('negro_ok', Object.entries(m).map(([k, v]) => k + '=' + v.toFixed(2)).join(' '));

      sessionStorage.setItem(STEP, '2');
      location.reload();
      return;
    }

    if (step === 2) {
      // 6. Tras recargar, Negro intenso se restaura y la tarjeta queda marcada.
      assert(appState.theme === 'amoled' && html.dataset.fil === 'negro' && active() === 'negro', 'restauración tras recarga: ' + appState.theme + '/' + html.dataset.fil + '/' + active());
      assert(getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)', 'fondo negro tras recarga');
      // Valor desconocido con otras preferencias que no deben perderse.
      localStorage.setItem(KEY, JSON.stringify({ ...stored(), theme: 'turquesa', calma: true, drafts: { s9: 'sigue aquí' } }));
      sessionStorage.setItem(STEP, '3');
      location.reload();
      return;
    }

    if (step === 3) {
      // 7. Fallback seguro: tema desconocido → Noche; calma y borradores intactos.
      assert(appState.theme === 'dark' && html.dataset.fil === 'noche' && active() === 'noche', 'fallback noche: ' + appState.theme + '/' + html.dataset.fil + '/' + active());
      assert(appState.calma === true && appState.drafts.s9 === 'sigue aquí', 'calma y borradores conservados');
      // Preferencia v0 heredada de Contraluz: «amoled».
      localStorage.removeItem(KEY);
      localStorage.setItem('contraluz.themePref', JSON.stringify('amoled'));
      sessionStorage.setItem(STEP, '4');
      location.reload();
      return;
    }

    // 8. v0 «amoled» → Negro intenso.
    assert(appState.theme === 'amoled' && html.dataset.fil === 'negro' && active() === 'negro', 'amoled v0 → negro: ' + appState.theme + '/' + html.dataset.fil + '/' + active());
    reportPhase('medidas', sessionStorage.getItem(MEASURE) ?? '');
    sessionStorage.clear();
    localStorage.clear();
    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('cases_failed', err?.message || String(err));
    sessionStorage.clear();
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('Tema Negro intenso montado en Chromium real: tres temas en Ajustes, persistencia, migración, contraste y semánticos invariantes',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Tema Negro Intenso Harness',
      reportTimeoutMs: 40_000,
      rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
    const medidas = result.phases.find(p => p.phase === 'page:negro_ok')?.detail;
    assert.ok(medidas, 'se midieron contrastes en negro');
    console.log('contrastes [data-fil=negro]:', medidas);
  });
