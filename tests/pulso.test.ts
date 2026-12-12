import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { projectPulso } from '../src/next3/data/pulso.ts';

const PROJECTS = [
  { id: '/repo/alfa', name: 'Alfa' },
  { id: '/repo/beta', name: 'Beta' },
];

// RF-10 / UX-43: permiso, error, pausa y ejecución se proyectan con categorías y textos distintos.
test('projectPulso: distingue permiso, aprobación, incierto, error, pausa y ejecución sin mezclar estados', () => {
  const res = projectPulso({
    projects: PROJECTS,
    activeProject: '/repo/alfa',
    sessions: [
      { id: '10', projectId: '/repo/alfa', title: 'Build API', agent: 'claude', state: 'running' },
      { id: '11', projectId: '/repo/alfa', title: 'Migración', agent: 'codex', state: 'error' },
    ],
    attention: [
      { id: 'perm:20:req-1', sessionId: '20', projectId: '/repo/beta', kind: 'permission', title: 'Autorizar Bash', detail: 'Claude · Despliegue Beta' },
      { id: '11', sessionId: '11', projectId: '/repo/alfa', kind: 'error', title: 'Migración', detail: 'El último envío falló' },
      { id: 'h4-90', sessionId: '', projectId: '/repo/alfa', kind: 'decision', title: 'Reconcilia · coolify.deploy', detail: 'coolify · staging' },
      { id: 'h4-91', sessionId: '', projectId: '/repo/alfa', kind: 'decision', title: 'Aprueba · cloudflare.dns', detail: 'cloudflare · api.ejemplo' },
    ],
    coreSessions: [
      { id: 10, project: '/repo/alfa', engine: 'claude', title: 'Build API', status: 'trabajando', paused: null },
      { id: 20, project: '/repo/beta', engine: 'claude', title: 'Despliegue Beta', status: 'trabajando', paused: null },
      { id: 21, project: '/repo/beta', engine: 'codex', title: 'Refactor pausado', status: 'esperando', paused: 'Esperando revisión humana' },
      { id: 22, project: '/repo/beta', engine: 'claude', title: 'Tests Beta', status: 'trabajando', paused: null },
    ],
    permissionsBySession: {
      '20': [{ requestId: 'req-1', toolName: 'Bash', summary: 'rm -rf dist' }],
    },
    streamingBySession: { '10': true, '20': true, '22': true },
    sendErrBySession: { '11': true },
  });

  // La sesión 20 tiene permiso pendiente: no se duplica y NO cuenta como en ejecución.
  assert.equal(res.requests.filter(r => r.sessionId === '20').length, 1);
  assert.equal(res.activity.some(a => a.sessionId === '20'), false);

  // La sesión 21 está pausada: aparece como pausa, no como ejecución.
  const paused = res.requests.find(r => r.sessionId === '21');
  assert.ok(paused);
  assert.equal(paused.kind, 'paused');
  assert.equal(paused.kindLabel, 'Pausada');
  assert.equal(paused.projectId, '/repo/beta');
  assert.equal(paused.inactiveProject, true);
  assert.equal(res.activity.some(a => a.sessionId === '21'), false);

  // La sesión 11 está en error: no cuenta como ejecución.
  const err = res.requests.find(r => r.sessionId === '11');
  assert.ok(err);
  assert.equal(err.kind, 'error');
  assert.equal(err.kindLabel, 'Error');
  assert.equal(err.tone, 'bad');

  // Aprobación e incierto H4 se distinguen entre sí.
  assert.equal(res.requests.find(r => r.attentionId === 'h4-90')?.kind, 'uncertain');
  assert.equal(res.requests.find(r => r.attentionId === 'h4-90')?.kindLabel, 'Incierto');
  assert.equal(res.requests.find(r => r.attentionId === 'h4-91')?.kind, 'approval');
  assert.equal(res.requests.find(r => r.attentionId === 'h4-91')?.kindLabel, 'Aprobación');

  // Actividad real: sólo sesiones 10 (Alfa) y 22 (Beta).
  assert.deepEqual(res.activity.map(a => a.sessionId).sort(), ['10', '22']);
  assert.equal(res.runningCount, 2);
  assert.equal(res.activeProjectCount, 2);
  assert.equal(res.pendingCount, res.requests.length);
});

// RF-10 / CA-02: recent_sessions cubre actividad, pausa y error de un proyecto inactivo no cargado en coreSessions.
test('projectPulso: proyecta actividad, pausa y error del proyecto inactivo desde recent_sessions sin duplicar PM', () => {
  const res = projectPulso({
    projects: PROJECTS,
    activeProject: '/repo/alfa',
    sessions: [],
    attention: [],
    recentSessions: [
      { project: '/repo/beta', sessionId: 31, isPm: false, name: 'Beta corriendo', engine: 'claude', closed: false, running: true },
      { project: '/repo/beta', sessionId: 32, isPm: false, name: 'Beta pausada', engine: 'codex', closed: false, paused: true, running: true },
      { project: '/repo/beta', sessionId: 33, isPm: false, name: 'Beta fallida', engine: 'claude', closed: false, lastOutcome: 'failed' },
      { project: '/repo/beta', sessionId: 99, isPm: true, name: 'PM Beta', engine: 'codex', closed: false, running: true },
    ],
  });

  assert.equal(res.activity.length, 1);
  assert.equal(res.activity[0].sessionId, '31');
  assert.equal(res.activity[0].projectId, '/repo/beta');
  assert.equal(res.activity[0].inactiveProject, true);
  assert.equal(res.runningCount, 1);
  assert.equal(res.activeProjectCount, 1);

  assert.equal(res.requests.length, 2);
  assert.equal(res.requests.find(r => r.sessionId === '32')?.kind, 'paused');
  assert.equal(res.requests.find(r => r.sessionId === '33')?.kind, 'error');
  assert.equal(res.requests.some(r => r.sessionId === '99'), false);
});

// RF-10 / CA-02: mismo permiso activo en attention (id de mensaje) y permissionsBySession no se duplica;
// dos permisos distintos de la misma sesión sí se conservan separados.
test('projectPulso: deduplica permiso activo por requestId canónico sin fusionar dos permisos distintos de la misma sesión', () => {
  const res = projectPulso({
    projects: PROJECTS,
    activeProject: '/repo/alfa',
    sessions: [
      { id: '10', projectId: '/repo/alfa', title: 'Alfa API', agent: 'claude', state: 'waiting' },
    ],
    attention: [
      { id: 'msg-uuid-1', sessionId: '10', projectId: '/repo/alfa', kind: 'permission', title: 'Autorizar Bash', detail: 'Claude · Alfa API', requestId: 'req-1' },
      { id: 'msg-uuid-2', sessionId: '10', projectId: '/repo/alfa', kind: 'permission', title: 'Autorizar Write', detail: 'Claude · Alfa API', requestId: 'req-2' },
    ],
    coreSessions: [
      { id: 10, project: '/repo/alfa', engine: 'claude', title: 'Alfa API', status: 'esperando', paused: null },
    ],
    permissionsBySession: {
      '10': [
        { requestId: 'req-1', toolName: 'Bash', summary: 'pnpm test' },
        { requestId: 'req-2', toolName: 'Write', summary: 'src/index.ts' },
      ],
    },
  });

  const perms = res.requests.filter(r => r.kind === 'permission' && r.sessionId === '10');
  assert.equal(perms.length, 2, 'exactamente dos permisos distintos, sin duplicar por doble fuente');
  assert.deepEqual(perms.map(p => p.key).sort(), ['perm:10:req-1', 'perm:10:req-2']);
  assert.equal(res.pendingCount, 2);
});

// RF-10 / CA-04: la fuente canónica vigente (core/world) manda sobre snapshots antiguos de recentSessions.
test('projectPulso: recentSessions con running/paused antiguo no resucita sesiones ya idle o done en core/world', () => {
  const res = projectPulso({
    projects: PROJECTS,
    activeProject: '/repo/alfa',
    sessions: [
      { id: '10', projectId: '/repo/alfa', title: 'Alfa terminada', agent: 'claude', state: 'done' },
      { id: '11', projectId: '/repo/alfa', title: 'Alfa reposo', agent: 'codex', state: 'idle' },
    ],
    attention: [],
    coreSessions: [
      { id: 10, project: '/repo/alfa', engine: 'claude', title: 'Alfa terminada', status: 'terminada', paused: null },
      { id: 20, project: '/repo/beta', engine: 'claude', title: 'Beta reposo', status: null, paused: null },
    ],
    recentSessions: [
      { project: '/repo/alfa', sessionId: 10, isPm: false, name: 'Alfa terminada', engine: 'claude', closed: false, running: true },
      { project: '/repo/alfa', sessionId: 11, isPm: false, name: 'Alfa reposo', engine: 'codex', closed: false, running: true, paused: true },
      { project: '/repo/beta', sessionId: 20, isPm: false, name: 'Beta reposo', engine: 'claude', closed: false, running: true },
      { project: '/repo/beta', sessionId: 25, isPm: false, name: 'Beta no cargada', engine: 'claude', closed: false, running: true },
    ],
    streamingBySession: { '10': false, '11': false, '20': false },
  });

  assert.deepEqual(res.activity.map(a => a.sessionId), ['25'], 'solo la sesión no cargada usa recentSessions');
  assert.equal(res.runningCount, 1);
  assert.equal(res.requests.length, 0, 'no resucita pausa antigua de sesión 11 ya en reposo');
});

// UX-43 / CA-04: vacío válido y estados globales de detención/pausa sin inventar entradas.
test('projectPulso: vacío válido, detenido y automatizaciones en pausa no inventan métricas ni filas', () => {
  const empty = projectPulso({
    projects: PROJECTS,
    activeProject: '/repo/alfa',
    sessions: [],
    attention: [],
  });
  assert.equal(empty.requests.length, 0);
  assert.equal(empty.activity.length, 0);
  assert.equal(empty.pendingCount, 0);
  assert.equal(empty.runningCount, 0);
  assert.equal(empty.activeProjectCount, 0);
  assert.equal(empty.halted, false);
  assert.equal(empty.automationsPaused, false);

  const halted = projectPulso({
    projects: PROJECTS,
    activeProject: '/repo/alfa',
    sessions: [],
    attention: [],
    halted: true,
    automationsPaused: true,
  });
  assert.equal(halted.halted, true);
  assert.equal(halted.automationsPaused, true);
  assert.equal(halted.pendingCount, 0);
  assert.equal(halted.runningCount, 0);
});

// Integración real del backend y store de Next3 con IPC controlado y dos proyectos.
test('Pulso (integración RealBackend + createApp): dos proyectos, navegación segura y actualización reactiva sin recargar', () => {
  const r = spawnSync(
    process.execPath,
    ['--conditions=browser', '--experimental-strip-types', 'tests/pulso.harness.mjs'],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

const CHROME_CANDIDATES = [
  process.env.FILIGRANAS_CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter((p): p is string => Boolean(p && existsSync(p)));

// Componente real Sidebar + Pulso compilado en dist/ con IPC Tauri controlado en Chromium.
test('Pulso (componente real en Chromium con IPC controlado y dos proyectos)', (t) => {
  if (!CHROME_CANDIDATES.length || !existsSync('dist/index.html')) {
    t.skip('Requiere dist/ compilado y Chromium/Chrome local');
    return;
  }
  const r = spawnSync(
    process.execPath,
    ['tests/pulsoBrowser.mjs'],
    { encoding: 'utf8', env: { ...process.env, FILIGRANAS_CHROME_BIN: CHROME_CANDIDATES[0] } },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
