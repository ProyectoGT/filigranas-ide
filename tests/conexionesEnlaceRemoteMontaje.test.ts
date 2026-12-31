import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';

// #400: Ajustes → Integraciones con el componente real y un IPC controlado. Enlazar un servicio de Coolify con el
// proyecto (sin pisar un entorno ocupado), quitarlo con confirmación y encender o apagar el servidor de Remote.
const ENTRY = `
const calls: { cmd: string; args: any }[] = [];
const de = (c: string) => calls.filter(x => x.cmd === c);
const inst = { instanceId: 'i1', name: 'casa', endpointUrl: 'https://coolify.example.test', status: 'connected', coolifyVersion: '4', lastError: null, capabilities: { supportsImmutableSha: true } };
const svc = (id: string, name: string) => ({ projectId: 'cp1', projectName: 'Web', environmentName: 'env', serviceId: id, serviceName: name, serviceKind: 'application', status: 'running', autoDeploy: false, repository: 'demo/web', branch: 'main', domains: [] });
let enlaces: any[] = [], seq = 0;
let servidor: any = { running: false, addr: null, connected: [] };
let falla = false;
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    calls.push({ cmd, args: JSON.parse(JSON.stringify(args ?? {})) });
    switch (cmd) {
      case 'coolify_instances_list': return [inst];
      case 'coolify_services_discover': return [svc('app-1', 'tienda'), svc('app-2', 'blog')];
      case 'coolify_links_list': return enlaces.filter(l => l.project === args.project);
      case 'coolify_link_save': { const l = { id: ++seq, createdAt: 1, ...args.input }; enlaces = [...enlaces, l]; return l; }
      case 'coolify_link_remove': enlaces = enlaces.filter(l => l.id !== args.linkId); return true;
      case 'remote_devices_list': return [];
      case 'remote_server_status': return servidor;
      case 'remote_server_start': if (falla) throw new Error('puerto ocupado'); return servidor = { running: true, addr: '192.168.1.20:47821', connected: [] };
      case 'remote_server_stop': return servidor = { running: false, addr: null, connected: [] };
      case 'remote_invite_create': return { id: 1, code: 'C', hostId: 'h', hostFingerprint: 'f', expiresAt: 1, link: 'filigranas-remote:abc' };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'task_flow': return { tasks: [], plans: [] };
      case 'session_list': case 'git_log': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'services_list':
      case 'inbox_list': case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links': return [];
      default: return null;
    }
  },
};
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
async function until(fn: () => boolean, m: string, t = 8000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (fn()) return; await new Promise(r => setTimeout(r, 15)); } throw new Error('Timeout: ' + m); }
const report = (b: string) => (window as any).__quickRunReport(b);

(async () => {
  try {
    const [{ render }, { appActions, appState }, { RealConexiones }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/views/Conexiones.tsx'),
    ]);
    await appActions.selectProject('A');
    let avisos = 0;
    const root = document.getElementById('root')!;
    render(() => <RealConexiones onLinksChange={() => { avisos++; }} />, root);
    const btn = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === t) as HTMLButtonElement | undefined;
    const enlazar = (e: string) => [...root.querySelectorAll('[data-coolify-link=' + e + ']')] as HTMLButtonElement[];

    // 1. Enlazar staging: lleva el servicio y el proyecto exactos y ocupa el entorno para los demás.
    await until(() => !!btn('Descubrir'), 'instancia');
    btn('Descubrir')!.click();
    await until(() => enlazar('staging').length === 2 && !enlazar('staging')[0]!.disabled, 'servicios con enlace');
    enlazar('staging')[0]!.click();
    await until(() => !!root.querySelector('[data-coolify-linked=staging]'), 'enlace visible');
    const i = de('coolify_link_save')[0]!.args.input;
    ok(i.project === 'A' && i.environment === 'staging' && i.appId === 'app-1' && i.instanceId === 'i1' && i.endpointUrl === inst.endpointUrl && i.deployPolicy === 'manual', 'enlace exacto: ' + JSON.stringify(i));
    ok(avisos === 1, 'Larry vuelve a leer los despliegues');
    await until(() => enlazar('staging').length === 1 && enlazar('staging')[0]!.disabled, 'el entorno ocupado no se pisa');
    ok(!enlazar('production')[0]!.disabled, 'producción sigue libre');

    // 2. Otro proyecto no ve el enlace.
    await appActions.selectProject('B');
    await until(() => !root.querySelector('[data-coolify-linked]') && enlazar('staging').length === 2, 'B sin enlaces de A');
    await appActions.selectProject('A');
    await until(() => !!root.querySelector('[data-coolify-linked=staging]'), 'enlace de A');

    // 3. Quitar pide confirmación.
    btn('Quitar enlace')!.click();
    await until(() => !!btn('Confirmar'), 'confirmación');
    ok(de('coolify_link_remove').length === 0, 'el primer clic no quita nada');
    btn('Confirmar')!.click();
    await until(() => !root.querySelector('[data-coolify-linked]'), 'enlace quitado');

    // 4. Remote: sin servidor no se invita; encenderlo abre la red privada y habilita la invitación.
    await until(() => !!btn('Encender'), 'botón para encender');
    ok(btn('Invitar equipo')!.disabled, 'sin servidor no se invita');
    falla = true;
    btn('Encender')!.click();
    await until(() => appState.toasts.some(t => t.message.includes('puerto ocupado')), 'el fallo se dice');
    ok(btn('Invitar equipo')!.disabled, 'un fallo no se presenta como encendido');
    falla = false;
    await until(() => !!btn('Encender') && !btn('Encender')!.disabled, 'reintento');
    btn('Encender')!.click();
    await until(() => !!btn('Apagar') && !btn('Invitar equipo')!.disabled, 'servidor encendido');
    ok(de('remote_server_start').at(-1)!.args.bindAddr === 'lan', 'abre la red privada: en loopback nadie podría entrar');
    btn('Invitar equipo')!.click();
    await until(() => root.textContent!.includes('filigranas-remote:abc'), 'invitación');
    btn('Apagar')!.click();
    await until(() => !!btn('Encender') && !root.textContent!.includes('filigranas-remote:abc'), 'apagar retira la invitación');
    await report('PASS');
  } catch (e: any) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
})();
`;

test('Integraciones: enlazar Coolify con el proyecto y encender Remote para invitar',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const { report } = await runHarness({ pages: { '/t.html': page('/t.tsx') }, modules: { '/t.tsx': ENTRY }, start: '/t.html', timeoutMs: 60_000 });
    assert.equal(report, 'PASS', report);
  });
