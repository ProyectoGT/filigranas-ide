import test from 'node:test';
import assert from 'node:assert/strict';
import { continuity, registerSwitchGuard, switchBlockers, resetContinuity } from '../src/continuity.ts';
import { permissionJournal, coordinatorJournal } from '../src/permissionJournal.ts';

test('los identificadores de terminal no se repiten', () => {
  resetContinuity();
  const a = continuity.nextTerminalId();
  continuity.setTerminals([{ id: a, project: '/p', number: 1 }], { '/p': a }, true);
  const b = continuity.nextTerminalId();
  assert.notEqual(a, b);
  assert.deepEqual(continuity.terminals.map((t) => t.id), [a]);
  assert.equal(continuity.terminalOpen, true);
});

test('un archivo sin guardar impide cambiar de interfaz y deja de hacerlo al guardarse', () => {
  resetContinuity();
  let dirty = true;
  const off = registerSwitchGuard(() => (dirty ? 'sin guardar' : null));
  assert.deepEqual(switchBlockers(), ['sin guardar']);
  dirty = false;
  assert.deepEqual(switchBlockers(), []);
  dirty = true;
  off();
  assert.deepEqual(switchBlockers(), []);
});

test('el diario conserva los permisos sin contestar hasta resolverse', () => {
  permissionJournal.clear();
  permissionJournal.record(7, { type: 'control_request', request_id: 'r1', request: { tool_name: 'Bash' } });
  permissionJournal.record(7, { type: 'permission', requestId: 'r2', toolCall: {} });
  permissionJournal.record(7, { type: 'assistant' });
  permissionJournal.record(8, { type: 'control_request', request_id: 'r3', request: {} });
  assert.deepEqual(permissionJournal.pending(7).map((m) => m.request_id ?? m.requestId), ['r1', 'r2']);
  permissionJournal.resolved('r1');
  assert.deepEqual(permissionJournal.pending(7).map((m) => m.requestId), ['r2']);
  // Una pausa o la salida del proceso invalida las peticiones de esa sesión.
  permissionJournal.record(7, { type: 'exit' });
  assert.deepEqual(permissionJournal.pending(7), []);
  assert.equal(permissionJournal.pending(8).length, 1);
});

test('el diario del Project Manager sigue el ciclo de vida de Codex sin duplicar', () => {
  coordinatorJournal.clear();
  const ask = (id: number) => coordinatorJournal.record('item/commandExecution/requestApproval', { threadId: 't1' }, id);
  ask(1); ask(1); ask(2);
  coordinatorJournal.record('item/agentMessage/delta', { threadId: 't1' }, null);
  assert.deepEqual(coordinatorJournal.pending('t1').map((a) => a.requestId), [1, 2]);
  coordinatorJournal.record('serverRequest/resolved', { requestId: 1 }, null);
  assert.deepEqual(coordinatorJournal.pending('t1').map((a) => a.requestId), [2]);
  coordinatorJournal.record('server/closed', {}, null);
  assert.deepEqual(coordinatorJournal.pending('t1'), []);
});

import { terminalHost, type LiveTerminal } from '../src/terminalHost.ts';

test('un terminal aparcado sigue vivo mientras su pestaña exista y se cierra al quitarla', () => {
  resetContinuity();
  let disposed = 0;
  const fake = (): LiveTerminal => ({ el: { remove() {} } as unknown as HTMLDivElement, dispose: () => { disposed++; } } as unknown as LiveTerminal);
  const a = continuity.nextTerminalId(), b = continuity.nextTerminalId();
  continuity.setTerminals([{ id: a, project: '/p', number: 1 }, { id: b, project: '/p', number: 2 }], {}, true);
  terminalHost.park(`t${a}`, fake());
  terminalHost.park(`t${b}`, fake());
  assert.equal(terminalHost.parkedCount, 2);
  // Cerrar la pestaña b en cualquier interfaz termina su proceso aparcado.
  continuity.setTerminals([{ id: a, project: '/p', number: 1 }], {}, true);
  assert.equal(disposed, 1);
  assert.equal(terminalHost.parkedCount, 1);
  // La interfaz que vuelve a mostrar a recoge el mismo terminal, sin crear otro.
  assert.ok(terminalHost.take(`t${a}`));
  assert.equal(terminalHost.parkedCount, 0);
});

import { streamJournal } from '../src/streamJournal.ts';

test('el búfer retiene el fragmento abierto antes y después de desmontar', () => {
  streamJournal.clear();
  streamJournal.record(1, { type: 'stream_event', n: 0 });
  assert.equal(streamJournal.size(1), 1, 'el prefijo montado también debe sobrevivir');
  streamJournal.detach(1);
  streamJournal.record(1, { type: 'stream_event', n: 1 });
  streamJournal.record(1, { type: 'stream_event', n: 2 });
  streamJournal.record(1, { type: 'control_request', request_id: 'x' });
  assert.equal(streamJournal.size(1), 3, 'los permisos van por su diario');
  // Un mensaje completo ya está en el historial: se descarta lo anterior.
  streamJournal.record(1, { type: 'assistant' });
  streamJournal.record(1, { type: 'stream_event', n: 3 });
  assert.deepEqual(streamJournal.attach(1).map((m) => m.n), [3]);
  assert.equal(streamJournal.size(1), 1, 'montar no consume el fragmento abierto');
  streamJournal.record(1, { type: 'stream_event', n: 4 });
  assert.equal(streamJournal.size(1), 2);
  streamJournal.record(1, { type: 'result' });
  assert.equal(streamJournal.size(1), 0, 'el final confirmado libera el fragmento');
});
