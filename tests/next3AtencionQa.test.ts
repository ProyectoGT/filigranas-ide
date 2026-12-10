import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { qaTarget } from '../src/next3/data/pure.ts';
const { localTarget } = await import('../src-tauri/src/browser/runtime.mjs');

// FE-11: la atención de un proyecto inactivo es visible con su dueño, y abrirla cambia primero de proyecto.
test('FE-11: aviso de otro proyecto lleva su dueño y abrirlo selecciona el proyecto propietario antes de la sesión', async () => {
  const { createApp } = await import('../src/next3/store.ts');
  const calls: string[] = [];
  let active = 'A';
  const backend: any = {
    activeProject: () => active,
    async world() {
      return {
        projects: [{ id: 'A', name: 'Alfa', path: '/a' }, { id: 'B', name: 'Beta', path: '/b' }],
        sessions: [{ id: 'sA', projectId: 'A', title: 'a', agent: 'Claude', state: 'idle', updatedAt: 1 }],
        agents: [], notes: [], canvas: {}, tasks: [], flows: [], runs: [], commits: [], changes: [], prs: [], releases: [],
        deploys: [], artifacts: [], containers: [], logs: [], qa: [], diff: '', away: [], files: [], services: [],
      };
    },
    async messages() { return []; },
    subscribe() { return () => {}; },
    externalAttention: () => [{ id: 'perm:sB:r1', title: 'Autorizar Bash', detail: 'Claude · sesión B', projectId: 'B', sessionId: 'sB', open: undefined }],
    async selectProject(id: string) { calls.push('project:' + id); active = id; },
    async openSession(sid: string) { calls.push('session:' + sid); },
  };
  const app = createApp(backend);
  await app.boot();
  const item = app.attention().find(x => x.id === 'perm:sB:r1');
  assert.ok(item, 'el permiso pendiente de B aparece en la campana');
  assert.equal(item!.projectId, 'B');
  assert.equal(item!.sessionId, 'sB');
  assert.ok(!app.w.sessions.some(s => s.projectId === 'B'), 'la lista local no incorpora sesiones de B');
  await app.openSession(item!.sessionId, item!.projectId);
  assert.deepEqual(calls, ['project:B', 'session:sB']);
  assert.equal(app.projectId(), 'B');
  assert.equal(app.sessionId(), 'sB');
});

// FE-14: la URL completa llega al runtime; la allowlist sigue siendo solo el origen.
test('FE-14: qaTarget separa URL completa, origen de allowlist y clave de página con query', () => {
  const t = qaTarget('http://127.0.0.1:1420/ajustes/permisos?tab=2#x');
  assert.equal(t!.url, 'http://127.0.0.1:1420/ajustes/permisos?tab=2#x');
  assert.equal(t!.origin, 'http://127.0.0.1:1420');
  assert.equal(t!.pageKey, '/ajustes/permisos?tab=2');
  assert.equal(qaTarget('no es url'), null);
  assert.equal(qaTarget(''), null);
});

test('FE-14: el runtime acepta la ruta+query del origen autorizado y sigue rechazando otro origen', async () => {
  const srv = createServer((_, r) => r.end('ok')); await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as any).port; srv.close();
  const t = qaTarget(`http://127.0.0.1:${port}/ruta?q=1`)!;
  assert.equal(localTarget(t.url, [t.origin]).search, '?q=1');
  assert.throws(() => localTarget(`http://127.0.0.1:${port + 1}/ruta?q=1`, [t.origin]), /qa_network_denied/);
});
