// FE-04 / CA-02: aislamiento del panel Context (contextoReal.ts) en el tiempo.
// tests/contextoReal.test.ts ya demuestra la proyección por estado (vacío, vínculo de sesión,
// tono de w.review, snapshot ajeno/cargando/error, demo vs producción) y el montaje A→B→A.
// Aquí solo se cubren lagunas de secuencia y propiedad: A→B→A sobre la proyección pura,
// respuestas tardías en ambos sentidos, fallo de lectura con recuperación y ausencia de caché
// compartida entre proyecciones (Equipo y Sesión incluidos).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildContextoRealVista,
  type ContextoPmVista,
  type ContextoVista,
} from '../src/next3/data/contextoReal.ts';
import type { World } from '../src/next3/data/backend.ts';
import type { Agent, Session, Task } from '../src/next3/types.ts';

const syncOf = (project: string, core: 'cargando' | 'ok' | 'error' = 'ok'): NonNullable<World['sync']> => ({
  project,
  core,
  docker: 'ok',
  pulls: 'ok',
  dockerStatus: null,
  dockerMessage: null,
});

const sessionOf = (id: string, projectId: string): Session => ({
  id,
  projectId,
  title: `Sesión ${id}`,
  agent: 'claude',
  model: 'claude-sonnet',
  state: 'idle',
  updatedAt: 1,
});

const taskOf = (over: Partial<Task> = {}): Task => ({
  id: 'T-1',
  title: 'Tarea de prueba',
  lane: 'claude',
  start: -10,
  state: 'running',
  phase: 'running',
  deps: [],
  model: 'claude',
  evidence: [],
  instructions: '',
  tools: [],
  ...over,
});

const agentOf = (id: string, projectId: string): Agent => ({
  id,
  name: id,
  role: 'Disponible',
  model: id,
  state: 'idle',
  projectId,
});

// Entradas independientes por llamada: una caché implícita de módulo no puede explicar la igualdad.
const proyectoA = () => ({
  projectId: '/proj-a',
  session: sessionOf('sA', '/proj-a'),
  tasks: [taskOf({ id: 'T-A', title: 'Tarea A', sessionId: 'sA', state: 'done', phase: 'done', criteria: 'Sin fuga A/B' })],
  review: { verdict: 'D-ROUTE', detail: 'Jev · decisión en A', ok: true },
  sync: syncOf('/proj-a', 'ok'),
  agents: [agentOf('ag-a', '/proj-a')],
});

const proyectoB = () => ({
  projectId: '/proj-b',
  session: sessionOf('sB', '/proj-b'),
  tasks: [taskOf({ id: 'T-B', title: 'Tarea B', sessionId: 'sB', state: 'running', phase: 'running' })],
  review: { verdict: 'D-SUP', detail: 'Jev · decisión en B', ok: false },
  sync: syncOf('/proj-b', 'ok'),
  agents: [agentOf('ag-b', '/proj-b')],
});

const pmTasks = (v: ContextoVista) => v.pm as Extract<ContextoPmVista, { mode: 'tasks' }>;
const pmStatus = (v: ContextoVista) => v.pm as Extract<ContextoPmVista, { mode: 'status' }>;
const sinDatosDe = (v: ContextoVista, marcas: string[]) => {
  const texto = JSON.stringify(v);
  for (const marca of marcas) assert.equal(texto.includes(marca), false, `no debe aparecer ${marca}: ${texto}`);
};

test('A→B→A en la proyección: al volver a A se reproduce A sin restos de B ni objetos compartidos', () => {
  const aPrimera = buildContextoRealVista(proyectoA());
  const b = buildContextoRealVista(proyectoB());
  const aSegunda = buildContextoRealVista(proyectoA());

  assert.deepEqual(aSegunda, aPrimera);
  assert.deepEqual(pmTasks(aSegunda).items.map(i => i.id), ['T-A']);
  assert.equal(aSegunda.jev.titulo, 'D-ROUTE');
  assert.deepEqual(aSegunda.agents.map(g => g.id), ['ag-a']);
  sinDatosDe(aSegunda, ['T-B', 'D-SUP', 'ag-b', '/proj-b']);

  // B tampoco arrastra A, y ninguna proyección comparte el array de items con otra.
  assert.deepEqual(pmTasks(b).items.map(i => i.id), ['T-B']);
  sinDatosDe(b, ['T-A', 'D-ROUTE', 'ag-a', '/proj-a']);
  assert.notStrictEqual(pmTasks(aSegunda).items, pmTasks(aPrimera).items);
  assert.notStrictEqual(pmTasks(aSegunda).items, pmTasks(b).items);
});

test('respuesta tardía de A mientras el proyecto activo es B: no verificable, identidad de B conservada y B se recupera', () => {
  const tardia = buildContextoRealVista({
    ...proyectoB(),
    tasks: proyectoA().tasks,
    review: proyectoA().review,
    agents: proyectoA().agents,
    sync: syncOf('/proj-a', 'ok'),
  });

  assert.equal(pmStatus(tardia).estado, 'no_verificable');
  assert.match(pmStatus(tardia).detalle, /otro proyecto/);
  assert.equal(tardia.jev.estado, 'no_verificable');
  assert.equal(tardia.jev.ok, false);
  // La identidad de la sesión activa no se oculta: solo se suprimen los datos ajenos.
  assert.equal(tardia.session?.id, 'sB');
  assert.deepEqual(tardia.agents, []);
  sinDatosDe(tardia, ['T-A', 'D-ROUTE', 'ag-a', '/proj-a']);

  // La respuesta propia de B, llegada después, repone B sin heredar la proyección tardía.
  const propia = buildContextoRealVista(proyectoB());
  assert.deepEqual(pmTasks(propia).items.map(i => i.id), ['T-B']);
  assert.equal(propia.jev.estado, 'atencion');
  assert.match(propia.jev.titulo, /D-SUP/);
  assert.deepEqual(propia.agents.map(g => g.id), ['ag-b']);
});

test('respuesta tardía de B al volver a A: se descarta y A sigue mostrando solo A', () => {
  const tardia = buildContextoRealVista({
    ...proyectoA(),
    tasks: proyectoB().tasks,
    review: proyectoB().review,
    agents: proyectoB().agents,
    sync: syncOf('/proj-b', 'ok'),
  });

  assert.equal(pmStatus(tardia).estado, 'no_verificable');
  assert.equal(tardia.jev.estado, 'no_verificable');
  assert.equal(tardia.session?.id, 'sA');
  sinDatosDe(tardia, ['T-B', 'D-SUP', 'ag-b', '/proj-b']);

  const restaurada = buildContextoRealVista(proyectoA());
  assert.deepEqual(pmTasks(restaurada).items.map(i => i.id), ['T-A']);
  assert.equal(restaurada.jev.estado, 'registrada');
  sinDatosDe(restaurada, ['T-B', 'D-SUP', 'ag-b', '/proj-b']);
});

test('fallo de lectura no es vacío ni conserva la proyección anterior: error explícito y recuperación idéntica', () => {
  const previa = buildContextoRealVista(proyectoA());
  const fallida = buildContextoRealVista({ ...proyectoA(), sync: syncOf('/proj-a', 'error') });

  assert.equal(pmStatus(fallida).estado, 'error');
  assert.equal(pmStatus(fallida).titulo, 'No disponible');
  assert.equal(fallida.jev.estado, 'error');
  assert.equal(fallida.jev.ok, false);
  assert.deepEqual(fallida.agents, []);
  sinDatosDe(fallida, ['T-A', 'D-ROUTE', 'ag-a']);

  const recuperada = buildContextoRealVista(proyectoA());
  assert.deepEqual(recuperada, previa);
  assert.notStrictEqual(pmTasks(recuperada).items, pmTasks(previa).items);
});

test('sin caché de recursos: mutar una proyección no altera las siguientes llamadas', () => {
  const primera = buildContextoRealVista(proyectoA());
  const items = pmTasks(primera).items;
  items[0].title = 'ALTERADO';
  items.push({ id: 'T-X', title: 'Inyectada', done: false, statusLabel: 'Pendiente', criteria: null });
  primera.agents.push(agentOf('intruso', '/proj-b'));

  const siguiente = buildContextoRealVista(proyectoA());
  assert.deepEqual(pmTasks(siguiente).items.map(i => [i.id, i.title]), [['T-A', 'Tarea A']]);
  assert.deepEqual(siguiente.agents.map(g => g.id), ['ag-a']);
  assert.notStrictEqual(pmTasks(siguiente).items, items);
});

test('Equipo y Sesión pertenecen al proyecto activo: ni agentes ni sesión de otro proyecto se proyectan', () => {
  const sesionAjena = buildContextoRealVista({
    ...proyectoA(),
    session: sessionOf('sB', '/proj-b'),
    agents: [agentOf('ag-a', '/proj-a'), agentOf('ag-b', '/proj-b')],
  });
  assert.equal(sesionAjena.session, undefined);
  assert.equal(pmStatus(sesionAjena).estado, 'no_verificable');
  assert.match(pmStatus(sesionAjena).detalle, /sesión activa no corresponde/);
  assert.deepEqual(sesionAjena.agents.map(g => g.id), ['ag-a']);
  sinDatosDe(sesionAjena, ['T-B', 'ag-b', 'sB']);

  const sinSesion = buildContextoRealVista({
    ...proyectoA(),
    session: undefined,
    agents: [agentOf('ag-b', '/proj-b')],
  });
  assert.equal(pmStatus(sinSesion).estado, 'sin_datos');
  assert.equal(pmStatus(sinSesion).titulo, 'Sin sesión activa');
  assert.deepEqual(sinSesion.agents, []);
  assert.equal(sinSesion.agentsEmpty, 'Sin agentes registrados en este proyecto.');
});
