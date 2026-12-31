import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';

// LAR-07 / RF-13 (Refs #172 #175 #170): IssuesPanel y StudioComparador montados desde el recorrido
// real de Tools.tsx (Larry → Issues, Studio → Versiones) con createApp + RealBackend + appActions
// sobre un IPC de Tauri controlado. Cubre A→B→A, referencia al borrador de la conversación dueña,
// feedback con la sesión dueña, errores visibles y desmontaje con lecturas en vuelo.
const ENTRY = `
const calls: { cmd: string; args: any }[] = [];
const pend: Record<string, ((v: any) => void)[]> = {};
const diferir = (k: string) => new Promise(r => (pend[k] ??= []).push(r));
const soltar = (k: string, v: any) => { const l = pend[k] ?? []; pend[k] = []; for (const r of l) r(v); };
const ses = (id: number, project: string) => ({ id, project, engine: 'claude', name: 'Sesión ' + project, providerSession: '', effort: null, worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, title: 'Sesión ' + project, status: null });
const isu = (n: number, title: string) => ({ id: 'I' + n, number: n, title, state: 'OPEN', stateReason: null, url: 'https://github.com/demo/x/issues/' + n, author: 'bilal', labels: [], createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', closedAt: null, commentsCount: 0 });
const repo = (project: string, issues: any[], error: string | null = null) => ({ project, repository: 'demo/' + project, owner: 'demo', repo: project, canonical: null, authenticated: !error, stateFilter: 'open', limit: 40, limitReached: false, error, errorKind: error ? 'auth_required' : null, fetchedAt: 1, issues });
const art = (id: number, version: number, project: string) => ({ id, version, project, logicalKey: 'pantalla-' + project, title: 'Pantalla ' + project, mime: 'text/plain', sha256: 'a'.repeat(64), bytes: 3, workId: null, sessionId: null, runId: null, originKind: null, originRef: null, parentArtifactId: null, status: 'published', reviewState: 'draft', approvedAt: null, previewCsp: '', iframeSandbox: '', createdAt: id });
const prev = (a: any) => ({ artifact: a, verifiedSha256: true, preview: { renderMode: 'text', csp: '', iframeSandbox: '', htmlDocument: null, contentUtf8: 'v' + a.version + ' de ' + a.project, contentBase64: null, implicitExecutionBlocked: false, blockedThreats: [] } });
const arts: Record<string, any[]> = { A: [art(1, 1, 'A'), art(2, 2, 'A')], B: [art(7, 1, 'B')] };
let issuesB = 0, studioA = 0;
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    calls.push({ cmd, args });
    switch (cmd) {
      case 'session_list': return args.project === 'A' ? [ses(11, 'A')] : [];
      case 'issues_list_repo':
        if (args.project === 'A') return diferir('lista-A');
        if (args.project === 'B') return ++issuesB === 1 ? repo('B', [], 'gh: autenticación requerida') : repo('B', [isu(9, 'Issue de B')]);
        throw new Error('proyecto inesperado');
      case 'issues_detail': return { project: args.project, repository: 'demo/' + args.project, owner: 'demo', repo: args.project, canonical: null, fetchedAt: 1, issue: { ...isu(args.number, args.project === 'A' ? 'Cola de reintentos' : 'Issue de B'), body: 'cuerpo', milestone: null } };
      case 'studio_artifact_list':
        if (args.project === 'A' && ++studioA === 1) return diferir('studio-A');
        if (args.project === 'A' && studioA === 2) throw new Error('studio caído');
        return arts[args.project] ?? [];
      case 'studio_artifact_preview': return prev([...arts.A, ...arts.B].find(a => a.id === args.artifactId));
      case 'studio_artifact_comment_list': return [];
      case 'studio_artifact_send_feedback':
        return { comment: { id: 99, artifactId: args.input.artifactId, project: args.input.project, body: args.input.comment, regionJson: null, author: 'tú', createdAt: 2 }, dispatched: true };
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'git_log': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'services_list':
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
const btn = (root: Element, texto: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;

(async () => {
  try {
    const [{ render }, { createSignal, Show }, { appActions, appState }, { RealBackend }, { createApp }, { Larry, Studio }] = await Promise.all([
      import('solid-js/web'), import('solid-js'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'), import('/src/next3/views/Tools.tsx'),
    ]);
    // Sin transiciones de vista (clase «calm» que ya respeta vt): en Chromium headless su callback puede
    // aplicarse mucho después y reordenar la selección de proyecto respecto a appActions.selectProject.
    document.documentElement.classList.add('calm');
    const app = createApp(new RealBackend());
    await app.boot();
    await appActions.selectProject('A');
    await app.openSession('11');
    await until(() => app.api.activeSession?.() === '11' && app.session()?.id === '11' && app.projectId() === 'A', 'conversación 11 de A activa');
    phase('boot');
    const [vista, setVista] = createSignal<'larry' | 'studio' | 'nada'>('larry');
    const root = document.getElementById('root')!;
    const dispose = render(() => <>
      <Show when={vista() === 'larry'}><Larry app={app} /></Show>
      <Show when={vista() === 'studio'}><Studio app={app} /></Show>
    </>, root);
    const toasts = () => app.toasts.map((t: any) => t.title + '|' + (t.detail ?? '')).join('\\n');

    // 1. Larry → Issues: etapa visible en modo real, con la entrada al registro y sin la nota de «más adelante».
    const etapa = [...root.querySelectorAll('.pipeline li')].find(li => li.querySelector('b')?.textContent === 'Issues') as HTMLElement;
    ok(etapa, 'la etapa Issues existe en el recorrido real de Larry');
    etapa.click();
    await until(() => !!root.querySelector('.iss'), 'IssuesPanel montado desde Tools');
    ok(root.querySelector('.iss [aria-label="Nueva issue"]') && !/más adelante/.test(root.querySelector('.entrega-body')?.textContent ?? ''), 'Issues permite anotar una nueva');
    ok(calls.some(c => c.cmd === 'issues_list_repo' && c.args.project === 'A'), 'lectura con el proyecto A');

    // 2. A→B→A: la lista tardía de A no aparece en B; B muestra su error real con Reintentar.
    await appActions.selectProject('B');
    await until(() => calls.some(c => c.cmd === 'issues_list_repo' && c.args.project === 'B'), 'lectura de B');
    soltar('lista-A', repo('A', [isu(5, 'Cola de reintentos')]));
    await until(() => !!root.querySelector('.iss-error'), 'error de B visible');
    ok(!root.textContent!.includes('Cola de reintentos'), 'la respuesta tardía de A no se pinta en B');
    ok(root.textContent!.includes('gh: autenticación requerida') && !root.textContent!.includes('Sin issues'), 'error real, no vacío');
    btn(root, 'Reintentar')!.click();
    await until(() => root.textContent!.includes('Issue de B'), 'reintento en B');

    // 3. En B no hay conversación: adjuntar no escribe en el borrador de A.
    (root.querySelector('.iss-row') as HTMLButtonElement).click();
    await until(() => !!btn(root, 'Adjuntar referencia'), 'detalle de B');
    ok(!btn(root, 'Vincular a tarea'), 'sin botón de vincular inventado');
    btn(root, 'Adjuntar referencia')!.click();
    await until(() => toasts().includes('Referencia no adjuntada'), 'aviso sin conversación dueña');
    ok(!(appState.drafts['11'] ?? '').includes('#9'), 'B no escribe en el borrador de A');

    // 4. Vuelta a A: relee A y la referencia va al borrador de su conversación.
    await appActions.selectProject('A');
    await until(() => calls.filter(c => c.cmd === 'issues_list_repo' && c.args.project === 'A').length === 2, 'relectura de A');
    soltar('lista-A', repo('A', [isu(5, 'Cola de reintentos')]));
    await until(() => !!root.querySelector('.iss-row'), 'lista de A');
    ok(!root.textContent!.includes('Issue de B'), 'nada de B en A');
    // Al cambiar de proyecto el núcleo rehace el layout del chat: se vuelve a abrir la conversación de A.
    if (app.api.activeSession?.() !== '11') await app.openSession('11');
    await until(() => app.api.activeSession?.() === '11', 'conversación de A activa otra vez');
    (root.querySelector('.iss-row') as HTMLButtonElement).click();
    await until(() => !!btn(root, 'Adjuntar referencia'), 'detalle de A');
    btn(root, 'Adjuntar referencia')!.click();
    await until(() => (appState.drafts['11'] ?? '').includes('#5 · Cola de reintentos'), 'referencia en el borrador de la sesión 11');

    // 5. Desmonte con lectura en vuelo: cambiar de etapa y resolver tarde no rompe ni deja rastro.
    await appActions.selectProject('B');
    await appActions.selectProject('A');
    await until(() => (pend['lista-A'] ?? []).length > 0, 'lectura de A en vuelo');
    app.setModes('entrega', 'resumen');
    await until(() => !root.querySelector('.iss'), 'panel desmontado');
    soltar('lista-A', repo('A', [isu(6, 'Tardía')]));
    await wait(50);
    ok(!root.textContent!.includes('Tardía'), 'la lectura tardía tras desmontar no aparece');
    phase('larry_ok');

    // 6. Studio → Versiones sin pantallas registradas: el comparador se alcanza y lee el proyecto A.
    setVista('studio');
    await until(() => !!btn(root, 'Versiones'), 'modo Versiones en Studio real sin pantallas');
    btn(root, 'Versiones')!.click();
    await until(() => !!root.querySelector('.studio-comparador'), 'StudioComparador montado desde Tools');
    await until(() => calls.some(c => c.cmd === 'studio_artifact_list' && c.args.project === 'A'), 'lista de A pedida');
    await appActions.selectProject('B');
    await until(() => root.textContent!.includes('Pantalla B') || !!root.querySelector('select[aria-label=Artefacto]'), 'B cargado');
    soltar('studio-A', arts.A);
    await wait(50);
    ok(!root.textContent!.includes('pantalla-A'), 'la lista tardía de A no aparece en B');
    ok((btn(root, 'Enviar feedback')?.disabled) === true, 'sin conversación de B: feedback deshabilitado');
    ok(/feedback a sesión queda deshabilitado/.test(root.textContent!), 'motivo visible');

    // 7. Vuelta a A: error real visible y Reintentar; feedback con la conversación dueña (11).
    await appActions.selectProject('A');
    await until(() => !!root.querySelector('.studio-comparador .sc-bad'), 'error de lista visible');
    ok(root.textContent!.includes('studio caído'), 'mensaje real del error');
    btn(root, 'Reintentar')!.click();
    await until(() => root.textContent!.includes('v2 de A'), 'versiones de A tras reintentar');
    await until(() => btn(root, 'Enviar feedback')?.disabled === false, 'feedback habilitado con la sesión de A');
    const fb = root.querySelector('textarea[aria-label=Feedback]') as HTMLTextAreaElement;
    fb.value = 'ajusta el margen'; fb.dispatchEvent(new InputEvent('input', { bubbles: true }));
    btn(root, 'Enviar feedback')!.click();
    await until(() => calls.some(c => c.cmd === 'studio_artifact_send_feedback'), 'feedback enviado');
    const envio = calls.find(c => c.cmd === 'studio_artifact_send_feedback')!.args.input;
    ok(envio.project === 'A' && envio.artifactId === 2 && envio.originSessionId === 11, 'feedback con proyecto, versión y sesión dueños: ' + JSON.stringify(envio));

    // 8. Volver a Pantalla y desmontar todo: sin errores.
    btn(root, 'Pantalla')!.click();
    await until(() => !root.querySelector('.studio-comparador'), 'vuelta a Pantalla');
    ok(root.textContent!.includes('Sin pantallas en Studio'), 'estado vacío real conservado');
    setVista('nada');
    dispose();
    phase('studio_ok');
    await report('PASS');
  } catch (e: any) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
})();
`;

test('Tools real: Larry→Issues y Studio→Versiones con A→B→A, borrador/sesión dueños, errores y desmontaje',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const { report } = await runHarness({ pages: { '/t.html': page('/t.tsx') }, modules: { '/t.tsx': ENTRY }, start: '/t.html', timeoutMs: 60_000 });
    assert.equal(report, 'PASS', report);
  });
