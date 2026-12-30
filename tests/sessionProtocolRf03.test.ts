// RF-03 / UX-37 (capa de protocolo) / CA-02 / CA-04: normalizador de sesión y diarios.
// Formatos tomados de lo que emiten `src-tauri/src/claude.rs` (Claude Code stream-json)
// y `src-tauri/src/acp.rs` (ACP: Codex, Gemini, OpenCode, Antigravity).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { historyTurns, normalizeSessionMsg, parseHistoryEntry } from '../src/app/domain/sessionProtocol.ts';
import { streamJournal } from '../src/streamJournal.ts';
import { permissionJournal } from '../src/permissionJournal.ts';

beforeEach(() => { streamJournal.clear(); permissionJournal.clear(); });

const claudeDelta = (delta: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta }, ...extra });
const acpUpdate = (update: Record<string, unknown>) => ({ type: 'update', update });

// ---------- Razonamiento real del proveedor (UX-37 / RF-03) ----------

test('Claude Code: thinking_delta es razonamiento, nunca texto visible', () => {
  assert.deepEqual(normalizeSessionMsg(claudeDelta({ type: 'thinking_delta', thinking: 'Reviso el diff.' })),
    { kind: 'reasoning_delta', text: 'Reviso el diff.' });
  assert.deepEqual(normalizeSessionMsg(claudeDelta({ type: 'text_delta', text: 'Hecho.' })), { kind: 'delta', text: 'Hecho.' });
});

test('Claude Code: deltas sin texto real (firma, JSON parcial, thinking vacío) no generan nada', () => {
  assert.equal(normalizeSessionMsg(claudeDelta({ type: 'signature_delta', signature: 'abc' })).kind, 'ignore');
  assert.equal(normalizeSessionMsg(claudeDelta({ type: 'input_json_delta', partial_json: '{"a"' })).kind, 'ignore');
  assert.equal(normalizeSessionMsg(claudeDelta({ type: 'thinking_delta', thinking: '' })).kind, 'ignore');
});

test('Claude Code: assistant con bloque thinking separa razonamiento de respuesta', () => {
  const ev = normalizeSessionMsg({
    type: 'assistant',
    message: { role: 'assistant', content: [
      { type: 'thinking', thinking: 'Pienso en el plan.', signature: 'sig' },
      { type: 'text', text: 'Respuesta visible.' },
    ] },
  });
  assert.deepEqual(ev, { kind: 'assistant_final', text: 'Respuesta visible.', reasoning: 'Pienso en el plan.' });
});

test('Claude Code: un turno sin razonamiento no inventa `reasoning`', () => {
  const ev = normalizeSessionMsg({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Hola.' }] } });
  assert.deepEqual(ev, { kind: 'assistant_final', text: 'Hola.' });
  assert.equal('reasoning' in ev, false);
});

test('Claude Code: bloque thinking solo, redacted_thinking o con campo text nunca contamina el texto', () => {
  assert.equal(normalizeSessionMsg({ type: 'assistant', message: { content: [{ type: 'redacted_thinking', data: 'xx' }] } }).kind, 'ignore');
  assert.deepEqual(normalizeSessionMsg({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Solo pienso.' }] } }),
    { kind: 'reasoning_delta', text: 'Solo pienso.' });
  // Un bloque de razonamiento con un `text` accesorio sigue sin ser respuesta.
  const ev = normalizeSessionMsg({ type: 'assistant', message: { content: [
    { type: 'thinking', thinking: 'Interno', text: 'NO VISIBLE' }, { type: 'text', text: 'Visible' },
  ] } });
  assert.equal(ev.kind, 'assistant_final');
  assert.equal((ev as { text: string }).text, 'Visible');
});

test('Claude Code: thinking + tool_use conserva acciones y razonamiento', () => {
  const ev = normalizeSessionMsg({ type: 'assistant', message: { content: [
    { type: 'thinking', thinking: 'Leo primero.' },
    { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.ts' } },
  ] } });
  assert.equal(ev.kind, 'tools');
  assert.deepEqual((ev as { reasoning?: string }).reasoning, 'Leo primero.');
  assert.equal((ev as { tools: { id: string }[] }).tools[0].id, 'tu1');
});

test('ACP: agent_thought_chunk es razonamiento; agent_message_chunk es respuesta', () => {
  assert.deepEqual(normalizeSessionMsg(acpUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Analizo.' } })),
    { kind: 'reasoning_delta', text: 'Analizo.' });
  assert.deepEqual(normalizeSessionMsg(acpUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Listo.' } })),
    { kind: 'delta', text: 'Listo.' });
  assert.equal(normalizeSessionMsg(acpUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '' } })).kind, 'ignore');
});

test('Historial Claude Code: thinking va a `reasoning` del turno y no al texto', () => {
  const turns = historyTurns([
    { type: 'user', message: { role: 'user', content: 'Arregla el test' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Miro el fallo.' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Arreglado.' }] } },
    { type: 'user', message: { role: 'user', content: 'Gracias' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'De nada.' }] } },
  ], 's1');
  assert.deepEqual(turns.map((t) => [t.role, t.text]), [['user', 'Arregla el test'], ['agent', 'Arreglado.'], ['user', 'Gracias'], ['agent', 'De nada.']]);
  assert.equal((turns[1] as { reasoning?: string }).reasoning, 'Miro el fallo.');
  assert.equal('reasoning' in turns[3], false, 'un turno sin razonamiento no lo inventa');
  for (const t of turns) assert.ok(!t.text.includes('Miro el fallo'));
});

test('Historial: parseHistoryEntry con thinking + texto separa ambos', () => {
  const item = parseHistoryEntry({ type: 'assistant', message: { role: 'assistant', content: [
    { type: 'thinking', thinking: 'R' }, { type: 'text', text: 'T' }] } }, 's', 0);
  assert.equal(item?.text, 'T');
  assert.equal((item as { reasoning?: string }).reasoning, 'R');
});

// ---------- Fronteras de subagente y permisos (CA-04) ----------

test('Subagente: se filtran deltas, assistant y result internos; control_request no se oculta', () => {
  const parent = { parent_tool_use_id: 'task1' };
  assert.equal(normalizeSessionMsg(claudeDelta({ type: 'text_delta', text: 'interno' }, parent)).kind, 'ignore');
  assert.equal(normalizeSessionMsg(claudeDelta({ type: 'thinking_delta', thinking: 'interno' }, parent)).kind, 'ignore');
  assert.equal(normalizeSessionMsg({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }] }, ...parent }).kind, 'ignore');
  assert.equal(normalizeSessionMsg({ type: 'result', is_error: true, result: 'x', ...parent }).kind, 'ignore');
  const perm = normalizeSessionMsg({ type: 'control_request', request_id: 'req-sub', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } }, ...parent });
  assert.equal(perm.kind, 'permission');
});

test('Permisos: los IDs de Claude Code y ACP conservan su identidad exacta', () => {
  const id = '3f2c1a9e-0b7d-4e1c-9a55-12ab34cd56ef';
  const claude = normalizeSessionMsg({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: 'a' } } });
  assert.deepEqual(claude, { kind: 'permission', perm: { requestId: id, toolName: 'Edit', summary: 'a' } });
  // ACP: el backend publica `"<sesión>:<id rpc>"`; ni se recorta ni se reinterpreta.
  const acp = normalizeSessionMsg({ type: 'permission', requestId: '7:0', toolCall: { title: 'Run ls', kind: 'execute', rawInput: { command: 'ls' } } });
  assert.equal(acp.kind === 'permission' && acp.perm.requestId, '7:0');
  assert.equal(normalizeSessionMsg({ type: 'control_request', request: { tool_name: 'Bash' } }).kind, 'ignore');
  assert.equal(normalizeSessionMsg({ type: 'permission', toolCall: {} }).kind, 'ignore');
});

// ---------- Cierre de turno sin convertir errores en éxito ----------

test('turn_end distingue result, turn_end, done, exit, paused y error', () => {
  for (const reason of ['result', 'turn_end', 'done', 'exit', 'paused', 'error'] as const) {
    const ev = normalizeSessionMsg({ type: reason });
    assert.equal(ev.kind, 'turn_end');
    assert.equal(ev.kind === 'turn_end' && ev.reason, reason);
  }
  assert.deepEqual(normalizeSessionMsg({ type: 'result', subtype: 'success', is_error: false, result: 'ok' }), { kind: 'turn_end', reason: 'result', error: undefined });
});

test('result de error sin texto en `result` no se presenta como éxito', () => {
  const maxTurns = normalizeSessionMsg({ type: 'result', subtype: 'error_max_turns', is_error: true });
  assert.equal(maxTurns.kind === 'turn_end' && maxTurns.reason, 'result');
  assert.ok(maxTurns.kind === 'turn_end' && maxTurns.error, 'debe llevar error');
  const exec = normalizeSessionMsg({ type: 'result', subtype: 'error_during_execution', is_error: false, errors: ['API caída'] });
  assert.equal(exec.kind === 'turn_end' && exec.error, 'API caída');
  const withText = normalizeSessionMsg({ type: 'result', subtype: 'success', is_error: true, result: 'Credit balance is too low' });
  assert.equal(withText.kind === 'turn_end' && withText.error, 'Credit balance is too low');
});

test('error ACP con mensaje u objeto conserva el motivo', () => {
  assert.deepEqual(normalizeSessionMsg({ type: 'error', message: 'backend down' }), { kind: 'turn_end', reason: 'error', error: 'backend down' });
  const obj = normalizeSessionMsg({ type: 'error', error: { code: -32603, message: 'Internal error' } });
  assert.equal(obj.kind === 'turn_end' && obj.error, 'Internal error');
  const bare = normalizeSessionMsg({ type: 'error' });
  assert.equal(bare.kind === 'turn_end' && bare.reason, 'error');
});

// ---------- Diario de permisos (continuidad tras desmontar / replay) ----------

test('permissionJournal: sin duplicados y con identidad exacta', () => {
  const req = { type: 'control_request', request_id: 'r1', request: { tool_name: 'Bash' } };
  permissionJournal.record(1, req);
  permissionJournal.record(1, req);
  permissionJournal.record(2, { type: 'permission', requestId: '2:5' });
  assert.equal(permissionJournal.pending(1).length, 1);
  permissionJournal.resolved('2:5');
  assert.equal(permissionJournal.pending(2).length, 0);
  assert.equal(permissionJournal.pending(1).length, 1, 'resolver otra sesión no toca esta');
});

test('permissionJournal: `result` de Claude Code descarta pendientes (el backend ya las retiró)', () => {
  permissionJournal.record(1, { type: 'control_request', request_id: 'r1' });
  permissionJournal.record(2, { type: 'control_request', request_id: 'r2' });
  assert.equal(permissionJournal.record(1, { type: 'result', subtype: 'success' }), true);
  assert.deepEqual(permissionJournal.pending(1), []);
  assert.equal(permissionJournal.pending(2).length, 1, 'otra sesión conserva su petición');
});

test('permissionJournal: fin de turno ACP o error descarta; el result de un subagente no', () => {
  permissionJournal.record(3, { type: 'permission', requestId: '3:1' });
  permissionJournal.record(3, { type: 'result', parent_tool_use_id: 'task' });
  assert.equal(permissionJournal.pending(3).length, 1);
  permissionJournal.record(3, { type: 'turn_end', stopReason: 'cancelled' });
  assert.deepEqual(permissionJournal.pending(3), []);
  permissionJournal.record(4, { type: 'permission', requestId: '4:1' });
  permissionJournal.record(4, { type: 'error', message: 'x' });
  assert.deepEqual(permissionJournal.pending(4), []);
});

test('permissionJournal: control_cancel_request retira la petición cancelada por Claude Code', () => {
  permissionJournal.record(1, { type: 'control_request', request_id: 'a' });
  permissionJournal.record(1, { type: 'control_request', request_id: 'b' });
  assert.equal(permissionJournal.record(1, { type: 'control_cancel_request', request_id: 'a' }), true);
  assert.deepEqual(permissionJournal.pending(1).map((m) => m.request_id), ['b']);
});

test('permissionJournal: acepta los mismos campos de ID que el normalizador', () => {
  permissionJournal.record(1, { type: 'control_request', requestId: 'cc' });
  permissionJournal.record(1, { type: 'permission', request_id: 'acp' });
  const pend = permissionJournal.pending(1);
  assert.equal(pend.length, 2);
  for (const m of pend) assert.equal(normalizeSessionMsg(m).kind, 'permission');
  permissionJournal.record(1, { type: 'control_request' });
  permissionJournal.record(1, { type: 'permission', requestId: '' });
  assert.equal(permissionJournal.pending(1).length, 2, 'sin ID no se registra');
});

// ---------- Diario de stream ----------

test('streamJournal: `done` cierra el fragmento igual que el resto de fines de turno', () => {
  streamJournal.record(1, claudeDelta({ type: 'text_delta', text: 'a' }));
  streamJournal.record(1, { type: 'done' });
  assert.equal(streamJournal.size(1), 0);
});

test('streamJournal: un subagente no vacía ni engorda el fragmento del turno principal', () => {
  streamJournal.record(1, claudeDelta({ type: 'text_delta', text: 'principal' }));
  streamJournal.record(1, claudeDelta({ type: 'text_delta', text: 'sub' }, { parent_tool_use_id: 't' }));
  streamJournal.record(1, { type: 'assistant', parent_tool_use_id: 't', message: { content: [] } });
  assert.equal(streamJournal.size(1), 1);
  assert.equal((streamJournal.attach(1)[0] as any).event.delta.text, 'principal');
});

test('streamJournal: replay del backend reemplaza el prefijo local (sin duplicados)', () => {
  const chunk = (text: string) => acpUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  streamJournal.record(1, chunk('uno'));
  streamJournal.record(1, { type: 'replay' });
  assert.equal(streamJournal.size(1), 0);
  streamJournal.record(1, chunk('uno'));
  assert.equal(streamJournal.size(1), 1);
  // Al terminar la reproducción sin turno en marcha, el historial ya es autoritativo.
  streamJournal.record(1, { type: 'ready', running: false });
  assert.equal(streamJournal.size(1), 0);
});

test('streamJournal: ready con turno en curso conserva el prefijo', () => {
  streamJournal.record(1, claudeDelta({ type: 'text_delta', text: 'a' }));
  streamJournal.record(1, { type: 'ready', running: true });
  assert.equal(streamJournal.size(1), 1);
});

test('streamJournal: datos corruptos se descartan sin romper', () => {
  for (const bad of [null, undefined, 42, 'x', {}, { type: 7 }, { type: '' }] as unknown[]) {
    streamJournal.record(1, bad as never);
    permissionJournal.record(1, (bad ?? {}) as never);
  }
  assert.equal(streamJournal.size(1), 0);
  assert.deepEqual(permissionJournal.pending(1), []);
  for (const bad of [null, undefined, 42, 'x', [], { type: 7 }, { type: 'update' }, { type: 'stream_event', event: null }])
    assert.equal(normalizeSessionMsg(bad).kind, 'ignore');
});

test('streamJournal: thinking se conserva para el remontaje pero los permisos no', () => {
  streamJournal.record(1, claudeDelta({ type: 'thinking_delta', thinking: 'p' }));
  streamJournal.record(1, { type: 'control_request', request_id: 'r' });
  streamJournal.record(1, { type: 'permission', requestId: '1:1' });
  assert.equal(streamJournal.size(1), 1);
  const copia = streamJournal.attach(1);
  copia.pop();
  assert.equal(streamJournal.size(1), 1, 'attach devuelve una copia');
});

test('resumen del permiso: legible si solo hay comando o ruta, y completo en cuanto hay algo más', () => {
  const pedir = (input: unknown) => (normalizeSessionMsg(({ type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', tool_name: 'Bash', input } })) as any).perm.summary;
  assert.equal(pedir({ command: 'pnpm test' }), 'pnpm test');
  assert.equal(pedir({ command: '' }), JSON.stringify({ command: '' }, null, 2));
  assert.equal(pedir({ file_path: ' ' }), JSON.stringify({ file_path: ' ' }, null, 2));
  const conMas = { command: 'pnpm test', cwd: '/etc', dangerouslyDisableSandbox: true };
  assert.equal(pedir(conMas), JSON.stringify(conMas, null, 2), 'nada de lo que se autoriza queda oculto');
  const ambos = { command: 'cat', file_path: '/a' };
  assert.equal(pedir(ambos), JSON.stringify(ambos, null, 2));
});
