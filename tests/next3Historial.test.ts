import test from 'node:test';
import assert from 'node:assert/strict';
import { historyTurns, normalizeSessionMsg } from '../src/app/domain/sessionProtocol.ts';

const use = (id: string, name: string, input: object) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, is_error = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error, content: 'x' }] } });

test('el historial agrupa las acciones en el turno del agente y aplica su resultado', () => {
  const turns = historyTurns([
    { type: 'user', message: { role: 'user', content: 'Hola' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Miro' }] } },
    use('a', 'Read', { file_path: 'x.ts' }), result('a'),
    use('b', 'Bash', { command: 'pnpm test' }), result('b', true),
    use('c', 'Edit', { file_path: 'y.ts' }),
  ], '1');
  assert.deepEqual(turns.map((t) => t.role), ['user', 'agent']);
  assert.deepEqual(turns[1].tools?.map((t) => [t.kind, t.label, t.status]), [['read', 'x.ts', 'ok'], ['run', 'pnpm test', 'failed'], ['edit', 'y.ts', 'failed']]);
});

test('los mensajes de un subagente no entran en la conversación y las acciones llegan en vivo', () => {
  assert.equal(normalizeSessionMsg({ ...use('a', 'Read', {}), parent_tool_use_id: 'z' }).kind, 'ignore');
  assert.equal(normalizeSessionMsg(use('a', 'Read', { file_path: 'x.ts' })).kind, 'tools');
  assert.deepEqual(normalizeSessionMsg(result('a')), { kind: 'tool_result', results: [{ id: 'a', ok: true }] });
});
