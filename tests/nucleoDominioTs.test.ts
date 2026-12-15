import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { escapeHtml, sanitizeUrl } from '../src/ui/sanitize.ts';
import { fechaLarga, diaDelAno, hhmm, hace, fmtTokens } from '../src/app/domain/formatters.ts';
import { createAsyncLoadGuard } from '../src/ui/asyncGuard.ts';
import { dispatchComposerSend, getSlashItems } from '../src/app/domain/slashCommands.ts';
import { insertBlockAtCaret, moveBlock, removeBlock } from '../src/orderedComposer.ts';
import { mergeLateHistory } from '../src/localMessages.ts';
import { canAcceptCandidate, summarizeEngineeringSnapshot, answerEngineeringQuery } from '../src/engineeringView.ts';
import { buildConsoleEquipoZone, projectDecisionsToPulso } from '../src/ui/jevContracts.ts';

const gate = { gateStatus: 'ready', deliverable: true, candidateSha: 'abcdef123456', worktreeState: 'clean', blockingReasons: [], counters: { totalCriteria: 1, requiredCriteria: 1, passed: 1, failed: 0, partial: 0, blocked: 0, stale: 0, notRun: 0, notApplicableJustified: 0 } };
const decision = (id: string, createdAt = 1): any => ({ decisionId: id, project: '/p', decisionKind: 'D-SKILL', tier: 'T0', mode: 'observe_only', reason: '', costTokens: 0, costMs: 1, createdAt });
// Carga el módulo real con sus fronteras IPC/store simuladas, sin DOM, red ni Tauri.
async function codexHarness() {
  const calls: any[] = [];
  const stub = { chats: { history: async () => [] }, coordinator: { open: async (_p: string, s: number) => ({ threadId: `t-${s}`, turns: [], model: null, activeTurn: null }), pendingApprovals: async () => [] }, coordinatorJournal: { pending: () => [] }, isTerminalResponseError: () => false, hhmm: () => '00:00', appState: { turnsBySession: {}, streamingBySession: {} }, appActions: new Proxy({}, { get: (_, key) => (...args: any[]) => calls.push([key, ...args]) }) };
  const source = (await readFile(new URL('../src/app/codexSessions.ts', import.meta.url), 'utf8')).replace(/^import .*;\n/gm, '');
  const key = `__codexAudit${Math.random().toString(36).slice(2)}`;
  (globalThis as any)[key] = stub;
  const prelude = `const {chats, coordinator, coordinatorJournal, isTerminalResponseError, hhmm, appState, appActions} = globalThis[${JSON.stringify(key)}];\n`;
  try { return { module: await import(`data:text/javascript;base64,${Buffer.from(prelude + stripTypeScriptTypes(source)).toString('base64')}`), calls, stub }; }
  finally { delete (globalThis as any)[key]; }
}

test('D1: URL local no puede convertirse en autoridad externa por barras inversas o controles', () => {
  for (const raw of ['/\\evil.test/x', '/%5cevil.test', '/%09/evil.test', '/\u0000/evil.test', 'javascript:1', 'vbscript:1', 'data:text/html,x', 'java%09script:1', 'java\tscript:1', '//evil.test']) {
    assert.equal(sanitizeUrl(raw), null, JSON.stringify(raw));
  }
  for (const raw of ['https://example.test/a?q=1&b=2', '/local/file', '#fragment', 'mailto:a@example.test']) {
    const safe = sanitizeUrl(raw);
    assert.ok(safe);
    assert.equal(sanitizeUrl(safe!), safe);
  }
  assert.equal(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  // Escape de texto crudo: una entidad literal debe seguir siendo texto tras un solo parseo HTML.
  assert.equal(escapeHtml('&lt;script&gt;'), '&amp;lt;script&amp;gt;');
});

test('D2: formatos rechazan números y fechas corruptos sin exponerlos en la UI', () => {
  for (const n of [NaN, Infinity, -Infinity, -1]) assert.equal(fmtTokens(n), '0');
  for (const value of [NaN, Infinity, -1, 1e99, 'Invalid Date', 'x'.repeat(10000)]) {
    assert.equal(hace(value), 'fecha desconocida');
  }
  const bad = new Date(NaN);
  assert.equal(fechaLarga(bad), 'fecha desconocida');
  assert.equal(hhmm(bad), '--:--');
  assert.equal(diaDelAno(bad), 0);
  assert.equal(fmtTokens(1500), '1.5k');
  assert.equal(fmtTokens(1500000), '1.5M');
});

test('D3: ordinal de calendario no pierde un día durante el horario de verano', () => {
  const old = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Madrid';
    assert.equal(diaDelAno(new Date(2026, 6, 1)), 182);
    assert.equal(diaDelAno(new Date(2024, 11, 31)), 366);
  } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
});

test('D2b: fechas inválidas tienen marcadores estables y un timestamp cero es válido', () => {
  assert.equal(hace('x'.repeat(10000)), 'fecha desconocida');
  assert.equal(fechaLarga(new Date(NaN)), 'fecha desconocida');
  assert.equal(hhmm(new Date(NaN)), '--:--');
  assert.equal(diaDelAno(new Date(NaN)), 0);
  assert.match(hace(0), /^hace \d+ d$/);
});

test('D4: abort reentrante no rehabilita tokens ni cancela el controlador equivocado', () => {
  const guard = createAsyncLoadGuard();
  const first = guard.begin();
  let nested: ReturnType<typeof guard.begin> | undefined;
  first.signal.addEventListener('abort', () => { nested = guard.begin(); }, { once: true });
  const outer = guard.begin();
  assert.equal(first.isCurrent(), false);
  assert.equal(outer.isCurrent(), false);
  assert.equal(outer.signal.aborted, true);
  assert.equal(nested?.isCurrent(), true);
  guard.cancel();
  assert.equal(nested?.signal.aborted, true);
  assert.equal(nested?.isCurrent(), false);
});

test('guardia: promesas A → B → A y desmontaje no escriben estado obsoleto', async () => {
  const guard = createAsyncLoadGuard();
  const writes: string[] = [];
  const completions: (() => void)[] = [];
  const jobs = ['A1', 'B', 'A2'].map((value) => {
    const token = guard.begin();
    return new Promise<void>((resolve) => completions.push(resolve)).then(() => { if (token.isCurrent()) writes.push(value); });
  });
  completions[2](); completions[0](); completions[1]();
  await Promise.all(jobs);
  assert.deepEqual(writes, ['A2']);
  const unmounted = guard.begin(); guard.cancel();
  assert.equal(unmounted.isCurrent(), false);
});

test('D5: slash exige comando exacto y no consume argumentos, comillas ni líneas extra', async () => {
  for (const input of ['/mod', '/re', '/modelo "hola mundo"', '/modelo\ntexto', '/modelo   argumento', '/inexistente', '/']) {
    let draft = input; let opened = 0; const sent: string[] = [];
    const items = (q: string) => getSlashItems(q, { sessionId: 's', isStreaming: false, onOpenModelMenu: () => { opened++; }, onOpenPermMenu: () => {}, onStopStream: () => {}, onInsertPrompt: () => { opened++; }, onToggleFocus: () => {}, onToggleConsole: () => {} });
    await dispatchComposerSend({ sessionId: 's', getDraft: () => draft, setDraft: (_, v) => { draft = v; }, getChips: () => [], setChips: () => {}, getSessionMeta: () => ({}), setSendError: () => {}, pendingSends: new Set(), getSlashItems: items, sendToBackend: async (_, text) => { sent.push(text); return { ok: true }; }, onToast: () => {} });
    assert.equal(opened, 0, input);
    assert.deepEqual(sent, [input]);
  }
});

test('D12: espera de visión o creación no envía fichas sustituidas ni borra nuevas ediciones', async () => {
  for (const phase of ['vision', 'ensure'] as const) {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    let draft = 'original'; let chips: any[] = [{ label: 'a', attachment: { kind: 'file', name: 'a.png', data: 'a' } }];
    let calls = 0;
    const sending = dispatchComposerSend({ sessionId: 's', getDraft: () => draft, setDraft: (_, v) => { draft = v; }, getChips: () => chips, setChips: (_, v) => { chips = v; }, getSessionMeta: () => ({}), setSendError: () => {}, pendingSends: new Set(), checkVision: phase === 'vision' ? async () => { await wait; return { ok: true }; } : undefined, ensureSession: phase === 'ensure' ? async () => { await wait; return 's'; } : undefined, sendToBackend: async () => { calls++; return { ok: true }; }, onToast: () => {} });
    if (phase === 'vision') chips = [{ label: 'b', attachment: { kind: 'file', name: 'b.png', data: 'b' } }];
    else draft = 'nuevo';
    release(); await sending;
    assert.equal(calls, 0, phase);
    assert.equal(draft, phase === 'ensure' ? 'nuevo' : 'original');
    assert.equal(chips[0].label, phase === 'vision' ? 'b' : 'a');
  }
});

test('D13: un envío fallido no sobrescribe el siguiente borrador', async () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  let draft = 'original';
  const sending = dispatchComposerSend({ sessionId: 's', getDraft: () => draft, setDraft: (_, v) => { draft = v; }, getChips: () => [], setChips: () => {}, getSessionMeta: () => ({}), setSendError: () => {}, pendingSends: new Set(), sendToBackend: async () => { await wait; return { ok: false }; }, onToast: () => {} });
  draft = 'siguiente'; release(); await sending;
  assert.equal(draft, 'siguiente');
});

test('D6: índices corruptos no borran ni reordenan bloques ajenos', () => {
  const blocks = [{ kind: 'text' as const, text: 'antes\n' }, { kind: 'file' as const, name: 'a.png', data: 'x' }, { kind: 'text' as const, text: 'después' }];
  for (const index of [NaN, Infinity, -1, 0.5, 99]) {
    assert.deepEqual(moveBlock(blocks, index, 1), blocks);
    assert.deepEqual(moveBlock(blocks, 1, index), blocks);
    assert.deepEqual(removeBlock(blocks, index), blocks);
    assert.deepEqual(insertBlockAtCaret(blocks, index, 1, { kind: 'text', text: 'X' }), blocks);
  }
  assert.deepEqual(removeBlock(blocks, 1), [{ kind: 'text', text: 'antes\ndespués' }]);
  assert.deepEqual(blocks[0], { kind: 'text', text: 'antes\n' });
});

test('compositor: conserva orden texto, archivo, referencia y saltos al insertar y mover', () => {
  const source: any[] = [{ kind: 'text', text: 'a\nb' }];
  const image: any = { kind: 'file', name: 'a.png', data: 'bytes' };
  const ref: any = { kind: 'ref', ref_kind: 'file', target: '/p/a.ts', label: 'a.ts' };
  const inserted = insertBlockAtCaret(source, 0, 2, image);
  assert.deepEqual(inserted, [{ kind: 'text', text: 'a\n' }, image, { kind: 'text', text: 'b' }]);
  const withRef = insertBlockAtCaret(inserted, 2, 0, ref);
  assert.deepEqual(withRef, [{ kind: 'text', text: 'a\n' }, image, ref, { kind: 'text', text: 'b' }]);
  assert.deepEqual(moveBlock(withRef, 2, 1), [{ kind: 'text', text: 'a\n' }, ref, image, { kind: 'text', text: 'b' }]);
  assert.deepEqual(source, [{ kind: 'text', text: 'a\nb' }]);
});

test('D7: historial no confunde adjuntos sin texto y elimina IDs duplicados', () => {
  const item = (id: string, text = '') => ({ id, type: 'userMessage', content: [{ text }] });
  const text = (it: ReturnType<typeof item>) => it.content[0].text;
  assert.deepEqual(mergeLateHistory([item('remote')], [item('local-1')], text).map((x) => x.id), ['remote', 'local-1']);
  assert.deepEqual(mergeLateHistory([item('a')], [item('b'), item('b')], text).map((x) => x.id), ['a', 'b']);
  assert.deepEqual(mergeLateHistory([item('remote', 'hola')], [item('local-1', 'hola')], text).map((x) => x.id), ['local-1']);
});

test('D7b: historial solapado no duplica un ID anterior al solape', () => {
  const a = { id: 'a', type: 'agentMessage' }; const b = { id: 'b', type: 'agentMessage' };
  assert.deepEqual(mergeLateHistory([a, b], [b, a], () => '').map((x) => x.id), ['a', 'b']);
});

test('D8: ingeniería no acepta ni anuncia evidencia contradictoria o ausente', () => {
  for (const bad of [{ ...gate, candidateSha: '' }, { ...gate, worktreeState: 'unknown' }, { ...gate, blockingReasons: ['pendiente'] }, { ...gate, counters: { ...gate.counters, failed: 1 } }]) {
    assert.equal(canAcceptCandidate(bad, false, '').allowed, false);
  }
  const snap: any = { workspace: { mode: 'engineering', riskProfile: 'standard' }, activeRevision: { revisionNo: 1, status: 'draft' }, revisions: [], decisions: [], counters: {} };
  assert.doesNotMatch(summarizeEngineeringSnapshot(snap).baselineLabel, /aprobada/);
  assert.match(answerEngineeringQuery('deliverable', snap, gate), /no entregable/i);
});

test('D8b: una revisión draft no equivale a baseline aprobado', () => {
  const snap: any = { workspace: { mode: 'engineering', riskProfile: 'standard' }, activeRevision: { revisionNo: 1, status: 'draft' }, revisions: [], decisions: [], counters: {} };
  assert.doesNotMatch(summarizeEngineeringSnapshot(snap).baselineLabel, /aprobada/);
  assert.match(answerEngineeringQuery('deliverable', snap, gate), /no entregable/i);
});

test('D9: Jev ordena por fecha, deduplica y rechaza costes inválidos y mezcla de proyectos', () => {
  assert.deepEqual(projectDecisionsToPulso([decision('old'), decision('new', 3), decision('new', 3), { ...decision('bad'), costTokens: NaN }]).map((d) => d.decisionId), ['new', 'old']);
  const manifests: any[] = [{ manifestId: 'old', project: '/p', tokensTotal: 1, createdAt: 1 }, { manifestId: 'new', project: '/p', tokensTotal: 8, createdAt: 2 }];
  assert.equal(buildConsoleEquipoZone([], manifests).lastManifestTokens, 8);
  assert.deepEqual(buildConsoleEquipoZone([decision('a'), { ...decision('b'), project: '/other' }], []).recentPulso, []);
});

test('D9b: Jev toma el manifiesto más reciente y rechaza costes inválidos por separado', () => {
  assert.equal(projectDecisionsToPulso([{ ...decision('bad'), costMs: Infinity }]).length, 0);
  assert.equal(buildConsoleEquipoZone([], [{ manifestId: 'bad', project: '/p', tokensTotal: -2, createdAt: 1 }] as any).lastManifestTokens, null);
  assert.equal(buildConsoleEquipoZone([], [{ manifestId: 'a', project: '/p', tokensTotal: 1, createdAt: 1 }, { manifestId: 'b', project: '/p', tokensTotal: 2, createdAt: 2 }] as any).lastManifestTokens, 2);
});

test('D9c: la proyección directa de Pulso tampoco mezcla propietarios', () => {
  assert.deepEqual(projectDecisionsToPulso([decision('a'), { ...decision('b'), project: '/other' }]), []);
});

test('D10: Codex no reutiliza la misma sesión de un proyecto distinto', async () => {
  const { module } = await codexHarness();
  await module.openCodexSession('/p', 1);
  await assert.rejects(module.openCodexSession('/other', 1), /proyecto/i);
});

test('D11: Codex deduplica items y no pinta herramientas desconocidas como verificadas', async () => {
  const { module } = await codexHarness();
  const turns = module.codexTurns([{ id: 'a', type: 'agentMessage', text: 'old' }, { id: 'a', type: 'agentMessage', text: 'new' }, { id: 'tool', type: 'commandExecution' }]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].text, 'new');
  assert.equal(turns[0].tools[0].status, 'running');
});

test('D11b: herramienta sin estado no se presenta como correcta', async () => {
  const { module } = await codexHarness();
  assert.equal(module.codexTurns([{ id: 't', type: 'commandExecution' }])[0].tools[0].status, 'running');
});

test('D11c: los campos nulos de historial Codex no rompen la proyección', async () => {
  const { module } = await codexHarness();
  assert.deepEqual(module.codexTurns([null, { id: '', type: 'agentMessage' }, { id: 'u', type: 'userMessage', content: [null, { text: 'hola' }] }]).map((t: any) => t.text), ['hola']);
});

test('D10b: Codex rechaza el mismo hilo para dos sesiones sin sobrescribir su dueño', async () => {
  const { module, stub } = await codexHarness();
  stub.coordinator.open = async () => ({ threadId: 'shared', turns: [], model: null, activeTurn: null });
  await module.openCodexSession('/p', 1);
  await assert.rejects(module.openCodexSession('/p', 2), /sesión|proyecto/i);
  assert.equal(module.codexInfo('1')?.threadId, 'shared');
  assert.equal(module.codexInfo('2'), null);
});

test('D14: Codex reabre tras cerrar el servidor y descarta aperturas anteriores al cierre', async () => {
  const { module, stub, calls } = await codexHarness();
  let count = 0;
  stub.coordinator.open = async (_p, s) => { count++; return { threadId: `t-${s}`, turns: [], model: null, activeTurn: null }; };
  await module.openCodexSession('/p', 1);
  module.handleCodexEvent({ method: 'server/closed' });
  await module.openCodexSession('/p', 1);
  assert.equal(count, 2);
  let release!: (v: any) => void;
  stub.coordinator.open = () => new Promise((resolve) => { release = resolve; });
  const pending = module.openCodexSession('/p', 2);
  module.handleCodexEvent({ method: 'server/closed' });
  const before = calls.length;
  release({ threadId: 'late', turns: [], model: null, activeTurn: null });
  await assert.rejects(pending, /cerr|obsolet/i);
  assert.equal(calls.length, before);
  assert.equal(module.codexInfo('2'), null);
});

test('D14b: reabrir con otro ID de hilo retira el anterior y sus eventos', async () => {
  const { module, stub, calls } = await codexHarness();
  await module.openCodexSession('/p', 1);
  module.handleCodexEvent({ method: 'server/closed' });
  stub.coordinator.open = async () => ({ threadId: 'replacement', turns: [], model: null, activeTurn: null });
  await module.openCodexSession('/p', 1);
  assert.equal(module.codexInfo('1')?.threadId, 'replacement');
  const before = calls.length;
  module.handleCodexEvent({ method: 'item/completed', params: { threadId: 't-1', item: { id: 'late', type: 'agentMessage', text: 'obsoleto' } } });
  assert.equal(calls.length, before);
});

test('D14c: una apertura que termina después de server/closed no escribe estado', async () => {
  const { module, stub, calls } = await codexHarness();
  let release!: (v: any) => void;
  stub.coordinator.open = () => new Promise((resolve) => { release = resolve; });
  const pending = module.openCodexSession('/p', 1);
  module.handleCodexEvent({ method: 'server/closed' });
  release({ threadId: 'late', turns: [], model: null, activeTurn: null });
  await assert.rejects(pending, /cerr|obsolet/i);
  assert.deepEqual(calls, []);
});

test('D14d: permisos que llegan tras cerrar el servidor no reaparecen', async () => {
  const { module, stub, calls } = await codexHarness();
  let release!: (v: any) => void;
  stub.coordinator.pendingApprovals = () => new Promise((resolve) => { release = resolve; });
  await module.openCodexSession('/p', 1);
  module.handleCodexEvent({ method: 'server/closed' });
  const before = calls.length;
  release([{ requestId: 'old', method: 'item/commandExecution/requestApproval', params: { command: 'stale' } }]);
  await Promise.resolve();
  assert.equal(calls.length, before);
});
