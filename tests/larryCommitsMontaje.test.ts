import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';

// #400: Larry → Commits con createApp + RealBackend + appActions sobre un IPC controlado. La propuesta se ve
// entera antes de aplicarla, se aplica lo que se ve y publicar sube la rama tras confirmar el código revisado.
const ENTRY = `
const calls: { cmd: string; args: any }[] = [];
const de = (c: string) => calls.filter(x => x.cmd === c);
let soltarPropuesta: ((v: any) => void) | null = null;
let diferir = false, parar: string | null = null, fallaPush = false, ramaActual = 'main', headActual = 'a'.repeat(40);
const plan = () => ({ checkout: 'A', branch: 'main', head: 'a'.repeat(40), commits: [{ message: 'fix(a): uno', files: ['src/a.ts', 'src/b.ts'] }, { message: 'docs: dos', files: ['LEEME.md'] }], notes: 'Nota de Larry', fallback: false });
const fila = (hash: string, subject: string) => ({ hash: hash.repeat(8), subject, author: 'Ana', date: '2026-12-01T10:00:00Z', refs: '', parents: [] });
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    calls.push({ cmd, args: JSON.parse(JSON.stringify(args ?? {})) });
    switch (cmd) {
      case 'larry_propose': return diferir ? new Promise(r => { soltarPropuesta = r; }) : plan();
      case 'larry_commit': {
        const exp = args.expected;
        if (!exp || exp.checkout !== 'A') throw new Error('el checkout cambió');
        if (exp.branch !== ramaActual) throw new Error('la rama cambió de «' + exp.branch + '» a «' + ramaActual + '»: vuelve a pedirle a Larry');
        if (exp.head !== headActual) throw new Error('HEAD cambió: vuelve a pedirle a Larry');
        return { created: ['abc1234 ' + args.commits[0].message], stopped: parar };
      }
      case 'git_status': return { branch: ramaActual, head: headActual.slice(0, 7), headSha: headActual, upstream: 'origin/' + ramaActual, ahead: 1, behind: 0, changes: [] };
      case 'git_log': return [fila('aaaaa', 'Commit local'), fila('bbbbb', 'Commit publicado')];
      case 'git_review_push': return { id: 'rev-1', message: 'Publicar main → origin/main', code: 'a1b2c3' };
      case 'git_push': if (fallaPush) throw new Error('rechazado por el remoto'); return 'rama publicada en origin/main';
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'session_list': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'services_list':
      case 'inbox_list': case 'coolify_links_list': case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links':
      case 'session_history': case 'recent_sessions': case 'home_summary': case 'home_activity': case 'provider_health': return [];
      default: return null;
    }
  },
};
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 8000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (fn()) return; await wait(15); } throw new Error('Timeout: ' + m); }
const phase = (p: string, d?: string) => (window as any).__quickRunPhase?.(p, d);
const report = (b: string) => (window as any).__quickRunReport(b);

(async () => {
  try {
    const [{ render }, { appActions, appState }, { RealBackend }, { createApp }, { Larry }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'), import('/src/next3/views/Tools.tsx'),
    ]);
    document.documentElement.classList.add('calm');
    const app = createApp(new RealBackend());
    await app.boot();
    await appActions.selectProject('A');
    await until(() => app.projectId() === 'A', 'proyecto A');
    app.setModes('entrega', 'commits');
    const root = document.getElementById('root')!;
    render(() => <Larry app={app} />, root);
    const btn = (re: RegExp) => [...root.querySelectorAll('button')].find(b => re.test(b.textContent?.trim() ?? '')) as HTMLButtonElement | undefined;
    const escribir = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new InputEvent('input', { bubbles: true })); };
    await until(() => !!btn(/^Pedir a Larry/), 'vista de commits');

    // 1. Sin propuesta no hay nada que aplicar; con ella se ven mensajes, archivos y nota.
    ok(!btn(/^Crear/), 'sin propuesta no se puede crear nada');
    btn(/^Pedir a Larry/)!.click();
    await until(() => root.querySelectorAll('[data-larry-commit]').length === 2, 'los dos commits propuestos');
    const texto = root.querySelector('[data-larry-plan]')!.textContent ?? '';
    for (const x of ['src/a.ts', 'src/b.ts', 'LEEME.md', 'Nota de Larry', 'main']) ok(texto.includes(x), 'la propuesta enseña ' + x);
    ok(de('larry_commit').length === 0, 'proponer no crea commits');
    phase('propuesta');

    // 2. Un refresco del mismo proyecto no la borra; descartar sí, sin crear nada.
    await appActions.selectProject('A');
    ok(!!root.querySelector('[data-larry-plan]'), 'refrescar no borra la propuesta');
    btn(/^Descartar/)!.click();
    await until(() => !root.querySelector('[data-larry-plan]'), 'propuesta descartada');
    ok(de('larry_commit').length === 0, 'descartar no crea commits');

    // 3. Si cambia la rama en el núcleo antes de aplicar, se envía checkout+rama+HEAD revisados y se rechaza.
    btn(/^Pedir a Larry/)!.click();
    await until(() => root.querySelectorAll('[data-larry-commit] input').length === 2, 'segunda propuesta');
    const m = root.querySelector<HTMLInputElement>('[data-larry-commit] input')!;
    escribir(m, '  ');
    ok(btn(/^Crear/)!.disabled, 'un mensaje vacío no se puede aplicar');
    escribir(m, 'fix(a): corregido');
    ramaActual = 'otra';
    btn(/^Crear 2 commits/)!.click();
    await until(() => de('larry_commit').length === 1, 'intento con rama cambiada enviado');
    ok(JSON.stringify(de('larry_commit')[0].args.expected) === JSON.stringify({ checkout: 'A', branch: 'main', head: 'a'.repeat(40) }), 'envía checkout, rama y HEAD revisados');
    await until(() => appState.toasts.some(t => t.message.includes('la rama cambió de «main» a «otra»')), 'rechazo por cambio de rama visible');
    ok(!!root.querySelector('[data-larry-plan]'), 'si el núcleo rechaza, la propuesta no se da por aplicada');

    // 3b. En la rama y HEAD revisados sí aplica exactamente lo que se ve, y una parada a medias se cuenta.
    ramaActual = 'main';
    parar = 'un hook lo impidió';
    btn(/^Crear 2 commits/)!.click();
    await until(() => de('larry_commit').length === 2, 'commit enviado');
    ok(JSON.stringify(de('larry_commit')[1].args.commits) === JSON.stringify([{ message: 'fix(a): corregido', files: ['src/a.ts', 'src/b.ts'] }, { message: 'docs: dos', files: ['LEEME.md'] }]), 'se aplica lo que se ve');
    ok(JSON.stringify(de('larry_commit')[1].args.expected) === JSON.stringify({ checkout: 'A', branch: 'main', head: 'a'.repeat(40) }), 'expected acompaña siempre a larry_commit');
    await until(() => appState.toasts.some(t => t.message.includes('1 de 2') && t.message.includes('un hook lo impidió')), 'la parada a medias se explica');
    await until(() => !root.querySelector('[data-larry-plan]'), 'la propuesta aplicada desaparece');
    phase('aplicar');

    // 4. Publicar: sin código no sube; cancelar descarta la revisión; con el código, sube lo revisado.
    await until(() => !!btn(/^Publicar…/) && !btn(/^Publicar…/)!.disabled, 'publicar disponible');
    btn(/^Publicar…/)!.click();
    await until(() => !!root.querySelector('[data-larry-push]'), 'revisión visible');
    ok(btn(/^Publicar$/)!.disabled, 'sin código no se publica');
    btn(/^Cancelar/)!.click();
    await until(() => de('cancel_review').length === 1, 'revisión cancelada');
    ok(de('git_push').length === 0, 'cancelar no publica');
    fallaPush = true;
    btn(/^Publicar…/)!.click();
    await until(() => !!root.querySelector('[data-larry-push] input'), 'segunda revisión');
    escribir(root.querySelector<HTMLInputElement>('[data-larry-push] input')!, 'a1b2c3');
    btn(/^Publicar$/)!.click();
    await until(() => (root.querySelector('[role=alert]')?.textContent ?? '').includes('rechazado por el remoto'), 'el rechazo se ve');
    fallaPush = false;
    btn(/^Publicar…/)!.click();
    await until(() => !!root.querySelector('[data-larry-push] input'), 'tercera revisión');
    escribir(root.querySelector<HTMLInputElement>('[data-larry-push] input')!, 'a1b2c3');
    btn(/^Publicar$/)!.click();
    await until(() => app.toasts.some((t: any) => t.title === 'Commits publicados'), 'publicación confirmada');
    const p = de('git_push').at(-1)!.args;
    ok(p.project === 'A' && p.setUpstream === false && p.proof.id === 'rev-1' && p.proof.typed === 'a1b2c3', 'publica lo revisado');
    phase('publicar');

    // 5. Una propuesta que llega tras cambiar de proyecto no se muestra en el otro.
    diferir = true;
    await until(() => !btn(/^Pedir a Larry/)!.disabled, 'libre');
    btn(/^Pedir a Larry/)!.click();
    await until(() => !!soltarPropuesta, 'propuesta en vuelo');
    await appActions.selectProject('B');
    soltarPropuesta!(plan());
    await wait(60);
    ok(appState.larryPlan === null, 'la propuesta de A no aparece en B');
    await report('PASS');
  } catch (e: any) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
})();
`;

test('Larry → Commits: propuesta visible, aplicar lo que se ve y publicar con el código revisado',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const { report } = await runHarness({ pages: { '/t.html': page('/t.tsx') }, modules: { '/t.tsx': ENTRY }, start: '/t.html', timeoutMs: 60_000 });
    assert.equal(report, 'PASS', report);
  });
