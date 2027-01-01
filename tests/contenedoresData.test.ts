import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anotarCpu,
  filas,
  hace,
  hora,
  memoria,
  mezclar,
  motivo,
  porcentaje,
  registro,
  type Historial,
  type LineaRegistro,
} from '../src/next3/data/contenedores.ts';
import type { DockerView, SandboxEnvironment } from '../src/ipc.ts';

test('memoria: convierte unidades binarias y decimales a MB e ignora entradas inválidas', () => {
  assert.deepEqual(memoria('612MiB / 2GiB'), [612, 2048]);
  assert.deepEqual(memoria('512KiB / 1.5GiB'), [1, 1536]);
  assert.deepEqual(memoria('100MB / 1GB'), [95, 954]);
  assert.deepEqual(memoria('1TiB / 2TB'), [1048576, 1907349]);
  assert.deepEqual(memoria('1048576B / 0B'), [1, 0]);
  assert.deepEqual(memoria(undefined), [0, 0]);
  assert.deepEqual(memoria('sin-datos'), [0, 0]);
  assert.deepEqual(memoria('120XYZ / 2GiB'), [0, 2048]);
});

test('porcentaje: analiza porcentajes válidos y devuelve null en valores no numéricos', () => {
  assert.equal(porcentaje('14.25%'), 14.25);
  assert.equal(porcentaje('0%'), 0);
  assert.equal(porcentaje('  3.5 % '), 3.5);
  assert.equal(porcentaje(undefined), null);
  assert.equal(porcentaje(''), null);
  assert.equal(porcentaje('--'), null);
});

test('motivo: distingue OOM, dead, códigos de error y salidas normales al parar', () => {
  assert.equal(motivo({ state: 'exited', exitCode: 137, oomKilled: true }), 'Se quedó sin memoria (código 137)');
  assert.equal(motivo({ state: 'exited', exitCode: null, oomKilled: true }), 'Se quedó sin memoria (código 137)');
  assert.equal(motivo({ state: 'dead', exitCode: 0, oomKilled: false }), 'Docker no pudo cerrarlo bien');
  for (const code of [0, 130, 137, 143]) {
    assert.equal(motivo({ state: 'exited', exitCode: code, oomKilled: false }), null, `salida normal ${code}`);
  }
  assert.equal(motivo({ state: 'exited', exitCode: null, oomKilled: false }), null);
  assert.equal(motivo({ state: 'exited', exitCode: 126, oomKilled: false }), 'No tiene permiso para ejecutar su comando (código 126)');
  assert.equal(motivo({ state: 'exited', exitCode: 127, oomKilled: false }), 'No encuentra el comando de arranque (código 127)');
  assert.equal(motivo({ state: 'exited', exitCode: 2, oomKilled: false }), 'Terminó con un error (código 2)');
});

test('hace: formatea minutos, horas y días, y devuelve vacío si la fecha falta o es futura', () => {
  const ahora = Date.parse('2026-12-31T12:00:00Z');
  assert.equal(hace('2026-12-31T11:59:30Z', ahora), 'menos de 1 min');
  assert.equal(hace('2026-12-31T11:45:00Z', ahora), '15 min');
  assert.equal(hace('2026-12-31T09:00:00Z', ahora), '3 h');
  assert.equal(hace('2026-12-29T10:00:00Z', ahora), '2 d');
  assert.equal(hace('2027-01-01T00:00:00Z', ahora), '');
  assert.equal(hace(null, ahora), '');
  assert.equal(hace('fecha-invalida', ahora), '');
});

test('filas y anotarCpu: proyectan compose, linked, sandboxes, fallos y recortan historial a 24 muestras', () => {
  const historial: Historial = new Map();
  const baseView = (cpuPercent: string): DockerView => ({
    status: 'ok',
    message: null,
    engine: 'Docker 27',
    composeFiles: ['compose.yml'],
    compose: [
      {
        id: 'c-run', name: 'db', image: 'pgvector:pg16', state: 'running', health: 'healthy',
        ports: ['5433→5432/tcp'], service: 'db', exitCode: null, oomKilled: false,
        startedAt: new Date(Date.now() - 120_000).toISOString(),
      },
      {
        id: 'c-unhealthy', name: 'api', image: 'node:24', state: 'running', health: 'unhealthy',
        ports: [], service: 'api', exitCode: null, oomKilled: false, startedAt: null,
      },
      {
        id: 'c-oom', name: 'worker', image: 'node:24', state: 'exited', health: null,
        ports: [], service: 'worker', exitCode: 137, oomKilled: true, startedAt: null,
      },
    ],
    linked: [
      {
        id: 'c-linked', name: 'mailpit', image: 'axllent/mailpit', state: 'exited', health: null,
        ports: ['8025→8025/tcp'], service: null, exitCode: 0, oomKilled: false, startedAt: null,
      },
    ],
    unlinked: [],
    images: [],
    stats: {
      'c-run': { cpuPercent, memUsage: '612MiB / 2GiB', memPercent: '30%' },
      'c-unhealthy': { cpuPercent: 'invalido', memUsage: '128MiB / 1GiB', memPercent: '12%' },
    },
  });

  // Llenar más de 24 muestras y comprobar que recorta a 24
  historial.set('c-viejo', [10, 20]);
  for (let i = 1; i <= 30; i++) {
    anotarCpu(historial, baseView(`${i}%`));
  }
  assert.equal(historial.has('c-viejo'), false, 'olvida contenedores que ya no están en stats');
  assert.equal(historial.has('c-unhealthy'), false, 'ignora CPU no numérica');
  assert.equal(historial.get('c-run')?.length, 24, 'recorta historial a 24 muestras');
  assert.deepEqual(historial.get('c-run')?.slice(0, 2), [7, 8]);
  assert.equal(historial.get('c-run')?.at(-1), 30);

  const sandboxes: SandboxEnvironment[] = [
    { id: 1, project: '/repo', workspaceId: 'ws:1', provider: 'sbx', runtimeId: 'sbx-ok', status: 'running', requiresReconciliation: false, createdAt: 1, updatedAt: 1 },
    { id: 2, project: '/repo', workspaceId: 'ws:2', provider: 'sbx', runtimeId: 'sbx-fail', status: 'failed', requiresReconciliation: false, createdAt: 1, updatedAt: 1 },
    { id: 3, project: '/repo', workspaceId: 'ws:3', provider: 'sbx', runtimeId: 'sbx-rec', status: 'running', requiresReconciliation: true, createdAt: 1, updatedAt: 1 },
    { id: 4, project: '/repo', workspaceId: 'ws:4', provider: 'sbx', runtimeId: 'sbx-gone', status: 'removed', requiresReconciliation: false, createdAt: 1, updatedAt: 1 },
  ];

  const out = filas('/repo', baseView('30%'), sandboxes, historial);
  assert.deepEqual(out.map(f => f.id), ['c-run', 'c-unhealthy', 'c-oom', 'c-linked', 'sbx-ok', 'sbx-fail', 'sbx-rec']);

  const run = out[0];
  assert.equal(run.state, 'running');
  assert.equal(run.linked, false);
  assert.equal(run.mem, 612);
  assert.equal(run.memMax, 2048);
  assert.match(run.uptime, /^en marcha/);
  assert.equal(run.fault, null);

  const unhealthy = out[1];
  assert.equal(unhealthy.state, 'error');
  assert.equal(unhealthy.fault, 'Está en marcha, pero no responde a su comprobación');
  assert.equal(unhealthy.uptime, 'en marcha');

  const oom = out[2];
  assert.equal(oom.state, 'error');
  assert.equal(oom.fault, 'Se quedó sin memoria (código 137)');
  assert.deepEqual(oom.cpu, []);
  assert.equal(oom.mem, 0);

  const linked = out[3];
  assert.equal(linked.linked, true);
  assert.equal(linked.state, 'stopped');
  assert.equal(linked.uptime, 'parado');

  const sbxOk = out[4];
  assert.equal(sbxOk.sandbox, true);
  assert.equal(sbxOk.state, 'running');
  assert.equal(sbxOk.fault, null);

  const sbxFail = out[5];
  assert.equal(sbxFail.state, 'error');
  assert.equal(sbxFail.fault, 'No se pudo preparar');

  const sbxRec = out[6];
  assert.equal(sbxRec.state, 'error');
  assert.equal(sbxRec.fault, 'Una operación quedó sin confirmar');
});

test('registro, mezclar y hora: parsean timestamps, limpian ANSI y ordenan de forma estable', () => {
  const raw = [
    '2026-12-31T14:00:01.123456789Z \u001b[32mready\u001b[0m',
    '  linea de continuacion sin fecha',
    '',
    '2026-12-31T14:00:05.000Z \u001b[31mWARN\u001b[0m check',
  ].join('\n');
  const logs = registro(raw);
  assert.equal(logs.length, 3);
  assert.equal(logs[0].texto, 'ready');
  assert.equal(logs[1].texto, '  linea de continuacion sin fecha');
  assert.equal(logs[1].at, logs[0].at, 'la continuación hereda el timestamp anterior');
  assert.equal(logs[2].texto, 'WARN check');
  assert.ok(logs[2].at > logs[0].at);

  const cmds: LineaRegistro[] = [
    { at: logs[0].at + 1000, texto: '$ psql -c "select 1"', tono: 'cmd' },
    { at: logs[0].at + 1000, texto: '1' },
  ];
  const merged = mezclar(logs, cmds);
  assert.deepEqual(merged.map(l => l.texto), [
    'ready',
    '  linea de continuacion sin fecha',
    '$ psql -c "select 1"',
    '1',
    'WARN check',
  ]);
  assert.equal(hora(0), '');
  assert.match(hora(logs[0].at), /^\d{2}:\d{2}:\d{2}$/);
});
