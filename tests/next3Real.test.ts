import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QA_MUTATING, linkPlan, noteOf, partsToDraft } from '../src/next3/data/pure.ts';

const img = { kind: 'image', label: 'foto.png', bytes: 10, attachment: { kind: 'image', name: 'foto.png', mediaType: 'image/png', data: 'x' }, preview: 'blob:1' } as any;
const doc = { kind: 'file', label: 'a.txt', bytes: 4, attachment: { kind: 'file', name: 'a.txt', data: 'x' } } as any;

test('compositor: los adjuntos quedan en su sitio como tokens numerados con sus fichas', () => {
  const { draft, chips } = partsToDraft([
    { kind: 'text', text: 'mira' }, { kind: 'file', name: 'foto.png', ready: img },
    { kind: 'text', text: 'y luego' }, { kind: 'file', name: 'a.txt', ready: doc },
  ]);
  assert.equal(draft, 'mira [Imagen 1] y luego [Archivo 2]');
  assert.deepEqual(chips.map(c => [c.ref, c.kind, c.label]), [[1, 'image', 'foto.png'], [2, 'file', 'a.txt']]);
});

test('compositor: un adjunto aún sin leer no se envía ni deja token', () => {
  const { draft, chips } = partsToDraft([{ kind: 'text', text: 'hola' }, { kind: 'file', name: 'x' }]);
  assert.equal(draft, 'hola');
  assert.equal(chips.length, 0);
});

test('lienzo: sólo las tarjetas c<id> son recuerdos', () => {
  assert.equal(noteOf('c42'), 42);
  assert.equal(noteOf('c1712345678901x'), null);
  assert.equal(noteOf('n3'), null);
});

test('lienzo: las aristas confirmadas entre recuerdos se crean y las retiradas se borran', () => {
  const plan = linkPlan(
    [{ from: 'c1', to: 'c2' }, { from: 'c2', to: 'c3', proposed: true }, { from: 'c1', to: 'propia' }, { from: 'c4', to: 'c4' }],
    [{ id: 9, from: 1, to: 2 }, { id: 10, from: 3, to: 1 }, { id: null, from: 5, to: 6 }],
  );
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.remove, [10]);
  assert.deepEqual(linkPlan([{ from: 'c7', to: 'c8' }], []).create, [[7, 8]]);
});

test('QA: toda acción que cambia la página exige concesión; leer no', () => {
  for (const k of ['click', 'fill', 'select', 'key', 'drag']) assert.ok(QA_MUTATING.has(k), k);
  for (const k of ['navigate', 'snapshot', 'screenshot', 'console']) assert.ok(!QA_MUTATING.has(k), k);
});

test('ControlSurface: cada token proviene de Control, del escritorio o de la onda', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync('src/app/control/control.css', 'utf8');
  const tokens = css + readFileSync('src/app/control/control-tokens.css', 'utf8');
  const used = new Set([...tokens.matchAll(/var\((--[\w-]+)/g)].map(m => m[1]));
  const sources = tokens + readFileSync('src/next3/pulido.css', 'utf8') +
    readFileSync('src/next3/views/Pulso.tsx', 'utf8');
  const defined = new Set([...sources.matchAll(/(--[\w-]+)['"]?\s*:/g)].map(m => m[1]));
  assert.deepEqual([...used].filter(v => !defined.has(v)), []);
  assert.match(readFileSync('src/app/control/ControlSurface.tsx', 'utf8'), /import '\.\/control-tokens\.css'/);
});

test('seguridad H2: window.__fil acotado a DEV y patches reactivo sin polling', async () => {
  const { readFileSync } = await import('node:fs');
  const ws = readFileSync('src/next3/views/Workspace.tsx', 'utf8');
  assert.match(ws, /if \(import\.meta\.env\.DEV\) \(window as any\)\.__fil = a;/);
  const patches = readFileSync('src/next3/patches/patches.ts', 'utf8');
  assert.equal(/window\.__fil\b/.test(patches), false);
  assert.equal(/\bsetInterval\(/.test(patches), false);
  assert.equal(patches.includes('createVisibilityPoller'), false);
  assert.match(patches, /createEffect\(/);
  assert.match(patches, /window\.__filTerm/);
});

test('Coolify H4: Next 3 usa coolify y no mantiene referencias a dokploy en modo real', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['src/next3/data/real.ts', 'src/next3/views/Conexiones.tsx', 'src/next3/views/Tools.tsx']) {
    const src = readFileSync(f, 'utf8');
    assert.equal(/dokploy/i.test(src), false, `${f} no debe referenciar dokploy`);
  }
});

test('continuidad Next 3: streaming, permisos pendientes y remontaje de sesión conservan mensajes', async () => {
  const { createApp } = await import('../src/next3/store.ts');
  let emit: ((e: any) => void) | null = null;
  const history = [
    { id: 'u1', sessionId: 's1', role: 'user' as const, author: 'Tú', at: 1, text: 'crea archivo' },
  ];
  const fakeBackend: any = {
    activeProject: () => 'p1',
    async world() {
      return {
        projects: [{ id: 'p1', name: 'prueba', path: '/tmp/prueba' }],
        sessions: [{ id: 's1', projectId: 'p1', title: 'sesión 1', agent: 'Claude', state: 'idle', updatedAt: 1 }],
        agents: [], notes: [], canvas: {}, tasks: [], flows: [], runs: [],
        commits: [], changes: [], prs: [], releases: [], deploys: [], artifacts: [],
        containers: [], logs: [], qa: [], diff: '', away: [], files: [], services: [],
      };
    },
    async messages(sid: string) { return sid === 's1' ? [...history] : []; },
    subscribe(fn: (e: any) => void) { emit = fn; return () => { emit = null; }; },
    // En modo real, abrir una sesión hace que el núcleo reenvíe su historial.
    async openSession(sid: string) { emit?.({ type: 'messages', sessionId: sid, streaming: false, messages: [...history] }); },
  };

  const app = createApp(fakeBackend);
  await app.boot();
  app.openSession('s1');
  assert.equal(app.messages().length, 1);

  // Durante streaming, un mensaje de texto del agente va al slot `streams`.
  emit!({
    type: 'messages',
    sessionId: 's1',
    streaming: true,
    messages: [
      ...history,
      { id: 'a1', sessionId: 's1', role: 'agent', author: 'Claude', at: 2, text: 'Voy a escribir...' },
    ],
  });
  assert.equal(app.messages().length, 1);
  assert.equal(app.streams.s1?.text, 'Voy a escribir...');

  // Si llega una tarjeta de permiso durante streaming, permanece en `messages` y en `attention()`, nunca en `streams`.
  emit!({
    type: 'messages',
    sessionId: 's1',
    streaming: true,
    messages: [
      ...history,
      { id: 'perm:s1:r1', sessionId: 's1', role: 'agent', author: 'Claude', at: 3, text: 'Write nativo.txt', permission: { id: 'r1', action: 'Autorizar Write', target: 'nativo.txt', risk: 'medium', status: 'pending' } },
    ],
  });
  assert.equal(app.streams.s1, undefined);
  assert.equal(app.messages().some((m: any) => m.permission?.id === 'r1' && m.permission?.status === 'pending'), true);

  // Al terminar el turno, la respuesta final queda en `messages` y sobrevive a cambiar de vista y volver.
  emit!({
    type: 'messages',
    sessionId: 's1',
    streaming: false,
    messages: [...history, { id: 'a2', sessionId: 's1', role: 'agent', author: 'Claude', at: 4, text: 'listo' }],
  });
  history.push({ id: 'a2', sessionId: 's1', role: 'agent', author: 'Claude', at: 4, text: 'listo' } as any);
  app.goHome();
  app.openSession('s1');
  assert.equal(app.messages().length, 2);
  assert.equal(app.messages()[1].text, 'listo');
});

test('entrar en una herramienta desde Inicio carga el historial de la conversación activa, una sola vez', async () => {
  const { createApp } = await import('../src/next3/store.ts');
  const abiertas: string[] = [];
  const app = createApp({
    activeProject: () => 'p1',
    async world() {
      return {
        projects: [{ id: 'p1', name: 'prueba', path: '/tmp/prueba' }],
        sessions: [{ id: 's1', projectId: 'p1', title: 'sesión 1', agent: 'Claude', state: 'idle', updatedAt: 1 }],
        agents: [], notes: [], canvas: {}, tasks: [], flows: [], runs: [], commits: [], changes: [], prs: [], releases: [], deploys: [],
        artifacts: [], containers: [], logs: [], qa: [], diff: '', away: [], files: [], services: [],
      };
    },
    async messages() { return []; },
    subscribe() { return () => {}; },
    async openSession(sid: string) { abiertas.push(sid); },
  } as any);
  await app.boot();
  assert.equal(app.home(), true);
  app.openTool('ajustes');
  assert.deepEqual(abiertas, ['s1']);
  app.openTool(null);
  app.openTool('entrega');
  assert.deepEqual(abiertas, ['s1'], 'ya fuera de Inicio no se vuelve a abrir');
  app.goHome();
  app.setProject('p1');
  assert.equal(app.home(), false);
  assert.deepEqual(abiertas, ['s1', 's1'], 'volver al proyecto activo también abre su historial');
});

test('Nueva sesión solo reutiliza una conversación cuyo historial se sabe vacío', async () => {
  const { createApp } = await import('../src/next3/store.ts');
  const antigua = { id: 's1', projectId: 'p1', title: 'Sesión nueva', agent: 'Claude', state: 'idle' as const, updatedAt: 1 };
  const abiertas: string[] = [];
  let creadas = 0;
  const app = createApp({
    activeProject: () => 'p1',
    async world() {
      return {
        projects: [{ id: 'p1', name: 'prueba', path: '/tmp/prueba' }],
        sessions: [antigua], agents: [], notes: [], canvas: {},
      };
    },
    subscribe() { return () => {}; },
    async createSession() {
      creadas++;
      app.setW('sessions', list => [...list, { ...antigua, id: 's2' }]);
      return 's2';
    },
    async openSession(sid: string) { abiertas.push(sid); },
  } as any);
  await app.boot();
  await app.newSession();
  await app.newSession();
  assert.equal(creadas, 1);
  assert.deepEqual(abiertas, ['s2', 's2']);
});
