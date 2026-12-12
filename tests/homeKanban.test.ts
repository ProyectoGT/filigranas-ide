import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeAgents, attentionText, buildKanban, filterKanban, kanbanCounts } from '../src/next3/data/homeKanban.ts';

const canonical = (over: Record<string, unknown> = {}) => ({
  id: 's1', projectId: 'A', title: 'Sesión', agent: 'claude', state: 'idle',
  updatedAt: 10, group: 'reposo', pending: null, ...over,
});
const recent = (over: Record<string, unknown> = {}) => ({
  project: 'B', sessionId: 2, isPm: false, name: 'Otra', engine: 'codex', task: null,
  closed: false, paused: false, running: false, lastOutcome: null, lastActiveMs: 5, ...over,
});

// RF-01: las cuatro columnas salen del estado real, no de una tarea paralela.
test('Kanban: cada estado canónico cae en su columna y conserva el motivo de atención', () => {
  const cards = buildKanban({
    sessions: [
      canonical({ id: 'run', state: 'running', group: 'trabajando' }),
      canonical({ id: 'perm', state: 'waiting', group: 'atencion', pending: 'Espera tu permiso' }),
      canonical({ id: 'err', state: 'error', group: 'atencion', pending: null }),
      canonical({ id: 'done', state: 'done', group: 'reposo' }),
      canonical({ id: 'review', state: 'done', group: 'atencion', pending: 'Terminada · sin revisar' }),
      canonical({ id: 'idle', state: 'idle', group: 'reposo' }),
      canonical({ id: 'wait', state: 'waiting', group: 'reposo', pending: null }),
    ],
    recents: [], attention: [],
  });
  const by = Object.fromEntries(cards.map(c => [c.key, c]));
  assert.equal(by.run.column, 'running');
  assert.equal(by.perm.column, 'attention');
  assert.equal(by.perm.reason, 'Espera tu permiso');
  assert.equal(by.perm.attentionKind, 'permiso');
  assert.equal(by.err.column, 'attention');
  assert.equal(by.err.attentionKind, 'error');
  assert.equal(by.done.column, 'done');
  assert.equal(by.review.column, 'attention');
  assert.equal(by.review.reason, 'Terminada · sin revisar');
  assert.equal(by.idle.column, 'pending');
  assert.equal(by.wait.column, 'attention');
  assert.equal(by.wait.reason, 'En espera');
  assert.equal(by.wait.attentionKind, 'pausa');
});

// RF-01: un proyecto inactivo también aparece, sin inventar estado ni duplicar la sesión activa.
test('Kanban: recent_sessions aporta los otros proyectos y no duplica la sesión canónica', () => {
  const cards = buildKanban({
    sessions: [canonical({ id: '1', state: 'running', group: 'trabajando' })],
    recents: [
      recent({ sessionId: 1, name: 'Duplicada' }),
      recent({ sessionId: 2, running: true }),
      recent({ sessionId: 3, paused: true }),
      recent({ sessionId: 4, lastOutcome: 'failed' }),
      recent({ sessionId: 5, closed: true }),
      recent({ sessionId: 9, isPm: true }),
    ],
    attention: [],
  });
  assert.equal(cards.filter(c => c.key === '1').length, 1);
  assert.equal(cards.find(c => c.key === '1')!.title, 'Sesión');
  assert.equal(cards.find(c => c.key === '2')!.column, 'running');
  assert.equal(cards.find(c => c.key === '3')!.column, 'attention');
  assert.equal(cards.find(c => c.key === '3')!.reason, 'Pausada');
  assert.equal(cards.find(c => c.key === '4')!.column, 'attention');
  assert.equal(cards.find(c => c.key === '4')!.attentionKind, 'error');
  assert.equal(cards.find(c => c.key === '5')!.column, 'done');
  assert.equal(cards.some(c => c.sessionId === '9'), false);
  assert.equal(cards.find(c => c.key === '2')!.projectId, 'B');
});

// FE-11/RF-01: un permiso de otro proyecto se ve y sabe a quién pertenece.
test('Kanban: el aviso sin sesión reciente crea una tarjeta con su proyecto dueño', () => {
  const cards = buildKanban({
    sessions: [], recents: [],
    attention: [{ sessionId: 's99', projectId: 'B', kind: 'permission', title: 'Autorizar Bash', detail: 'Codex · sesión B' }],
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].column, 'attention');
  assert.equal(cards[0].projectId, 'B');
  assert.equal(cards[0].sessionId, 's99');
  assert.equal(cards[0].reason, 'Espera tu permiso');
  assert.equal(cards[0].attentionKind, 'permiso');
});

// RF-01/UX-10: las propuestas a Brain y los avisos externos sin sesión siguen visibles.
test('Kanban: un aviso sin sesión crea tarjeta y conserva su atención para abrirla', () => {
  const cards = buildKanban({
    sessions: [], recents: [],
    attention: [
      { id: 'note-1', sessionId: '', projectId: 'A', kind: 'proposal', title: 'Añadir caché', detail: 'Propuesta a Brain · Jev' },
      { id: 'ext-1', sessionId: '', projectId: 'B', kind: 'decision', title: 'Elegir rama', detail: 'Aviso externo' },
      { id: 'perm-1', sessionId: 's1', projectId: 'A', kind: 'permission', title: 'Bash', detail: 'Claude' },
    ],
  });
  const note = cards.find(c => c.key === 'attn:note-1')!;
  assert.equal(note.column, 'attention');
  assert.equal(note.sessionId, null);
  assert.equal(note.projectId, 'A');
  assert.equal(note.reason, 'Propuesta para Brain');
  assert.equal(note.attentionId, 'note-1');
  assert.equal(cards.find(c => c.key === 'attn:ext-1')!.reason, 'Aviso externo');
  assert.equal(cards.filter(c => c.sessionId === 's1').length, 1);
});

test('Kanban: filtros por proyecto, agente y estado, contadores y agentes activos', () => {
  const cards = buildKanban({
    sessions: [
      canonical({ id: 'a', projectId: 'A', agent: 'claude', state: 'running', group: 'trabajando' }),
      canonical({ id: 'b', projectId: 'A', agent: 'codex', state: 'idle', group: 'reposo' }),
      canonical({ id: 'c', projectId: 'B', agent: 'claude', state: 'done', group: 'reposo' }),
    ],
    recents: [], attention: [],
  });
  assert.deepEqual(filterKanban(cards, { project: 'A', agent: 'all', column: 'all' }).map(c => c.key).sort(), ['a', 'b']);
  assert.deepEqual(filterKanban(cards, { project: 'all', agent: 'claude', column: 'all' }).map(c => c.key).sort(), ['a', 'c']);
  assert.deepEqual(filterKanban(cards, { project: 'all', agent: 'all', column: 'running' }).map(c => c.key), ['a']);
  assert.deepEqual(kanbanCounts(cards), { pending: 1, running: 1, attention: 0, done: 1 });
  assert.equal(activeAgents(cards), 1);
});

// RF-01/UX-36: la búsqueda combina con los filtros y encuentra por título, motivo o carpeta del proyecto.
test('Kanban: la búsqueda filtra por título, motivo y proyecto sin distinguir acentos', () => {
  const cards = buildKanban({
    sessions: [
      canonical({ id: 'a', projectId: '/p/alfa', title: 'Migración de índices', state: 'running', group: 'trabajando' }),
      canonical({ id: 'b', projectId: '/p/alfa', title: 'Revisar login', state: 'error', group: 'atencion' }),
    ],
    recents: [recent({ project: '/p/beta', sessionId: 7, name: 'Caché', paused: true })],
    attention: [],
  });
  const q = (query: string, project = 'all') => filterKanban(cards, { project, agent: 'all', column: 'all', query }).map(c => c.key).sort();
  assert.deepEqual(q('migracion'), ['a']);
  assert.deepEqual(q('ERROR'), ['b']);
  assert.deepEqual(q('beta'), ['7']);
  assert.deepEqual(q('pausa', '/p/alfa'), []);
  assert.deepEqual(q('  '), ['7', 'a', 'b']);
});

// UX-43: error, permiso, pausa y revisión comparten columna pero se leen sin depender del color.
test('Kanban: el motivo de atención nombra su tipo sin repetirlo', () => {
  assert.equal(attentionText({ attentionKind: 'error', reason: 'Error en el último envío' }), 'Error en el último envío');
  assert.equal(attentionText({ attentionKind: 'error', reason: 'La última ejecución falló' }), 'Error · La última ejecución falló');
  assert.equal(attentionText({ attentionKind: 'permiso', reason: 'Espera tu permiso' }), 'Espera tu permiso');
  assert.equal(attentionText({ attentionKind: 'pausa', reason: 'Pausada' }), 'Pausada');
  assert.equal(attentionText({ attentionKind: 'pausa', reason: 'En espera' }), 'Pausa · En espera');
  assert.equal(attentionText({ attentionKind: 'revision', reason: 'Propuesta para Brain' }), 'Revisión · Propuesta para Brain');
  assert.equal(attentionText({ attentionKind: null, reason: null }), null);
});
