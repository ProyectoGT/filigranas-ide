import assert from 'node:assert/strict';
import test from 'node:test';
import { validateBlocksForAdapter } from '../src/orderedComposer.ts';
import { dispatchComposerSend, type ComposerChip, type VisionCheckResult } from '../src/app/domain/slashCommands.ts';

function visionHarness(checkVision: () => Promise<VisionCheckResult>, engine = 'codex') {
  const attachment = { kind: 'file' as const, name: 'captura.png', data: 'aGVsbG8=' };
  const chip: ComposerChip = { label: 'captura.png', bytes: 5, kind: 'image', attachment };
  const drafts: Record<string, string> = { s1: 'revisa [Imagen 1]' };
  const chipsBy: Record<string, ComposerChip[]> = { s1: [chip] };
  const meta: Record<string, { effort: string; engine: string; model: string }> = {
    s1: { effort: 'Medio', engine, model: 'modelo-a' },
  };
  const sendErr: Record<string, boolean> = {};
  const pendingSends = new Set<string>();
  const calls: unknown[][] = [];
  const toasts: string[] = [];

  const send = () =>
    dispatchComposerSend({
      sessionId: 's1',
      getDraft: (id) => drafts[id] ?? '',
      setDraft: (id, val) => { drafts[id] = val; },
      getChips: (id) => chipsBy[id] ?? [],
      setChips: (id, next) => { chipsBy[id] = next; },
      getSessionMeta: (id) => meta[id],
      setSendError: (id, err) => { sendErr[id] = err; },
      pendingSends,
      checkVision: async (_eng, text, attachments) => checkVision(),
      sendToBackend: async (_sid, text, effort, attachments, blocks) => {
        calls.push([text, effort, attachments, blocks]);
        return { ok: true };
      },
      onToast: (m) => toasts.push(m),
    });

  return { drafts, chipsBy, meta, sendErr, pendingSends, calls, toasts, chip, attachment, send };
}

test('CH-01..02: el envío inline bloquea imágenes en adaptador sin visión sin perder el borrador ni las fichas', async () => {
  const h = visionHarness(async () =>
    validateBlocksForAdapter(
      [
        { kind: 'text', text: 'revisa [Imagen 1]' },
        { kind: 'file', name: 'captura.png', data: 'aGVsbG8=' },
      ],
      { vision: false, interleavedImages: false, steer: false },
    ),
  'opencode');

  await h.send();
  assert.equal(h.calls.length, 0);
  assert.equal(h.drafts.s1, 'revisa [Imagen 1]');
  assert.deepEqual(h.chipsBy.s1, [h.chip]);
  assert.equal(h.sendErr.s1, true);
  assert.ok(h.toasts.some((m) => m.includes('no admite imágenes')));
});

test('dos envíos con la consulta de visión pendiente despachan una sola vez', async () => {
  let release!: (v: VisionCheckResult) => void;
  let queries = 0;
  const answer = new Promise<VisionCheckResult>((resolve) => { release = resolve; });
  const h = visionHarness(() => {
    queries += 1;
    return answer;
  });

  const first = h.send();
  const second = h.send();
  assert.equal(queries, 1);
  assert.equal(h.pendingSends.has('s1'), true);
  release({ ok: true });
  await Promise.all([first, second]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.pendingSends.size, 0);
});

test('rechazo o error de visión conservan el borrador, liberan la reserva y permiten reintentar', async () => {
  for (const fail of ['denied', 'error'] as const) {
    let queries = 0;
    const h = visionHarness(async () => {
      if (++queries > 1) return { ok: true };
      if (fail === 'error') throw new Error('sin conexión');
      return { ok: false, message: 'No admite imágenes' };
    });

    await h.send();
    assert.equal(h.calls.length, 0);
    assert.equal(h.drafts.s1, 'revisa [Imagen 1]');
    assert.deepEqual(h.chipsBy.s1, [h.chip]);
    assert.equal(h.pendingSends.size, 0);

    await h.send();
    assert.equal(h.calls.length, 1);
  }
});

test('editar texto, fichas o modelo durante la consulta no envía ni borra contenido nuevo', async () => {
  for (const change of ['text', 'chips', 'model'] as const) {
    let release!: (v: VisionCheckResult) => void;
    const h = visionHarness(() => new Promise<VisionCheckResult>((resolve) => { release = resolve; }));

    const sending = h.send();
    if (change === 'text') h.drafts.s1 = 'texto nuevo';
    if (change === 'chips') h.chipsBy.s1 = [];
    if (change === 'model') h.meta.s1.model = 'modelo-b';
    release({ ok: true });
    await sending;

    assert.equal(h.calls.length, 0);
    assert.equal(h.pendingSends.size, 0);
    assert.equal(h.drafts.s1, change === 'text' ? 'texto nuevo' : 'revisa [Imagen 1]');
    assert.equal(h.chipsBy.s1.length, change === 'chips' ? 0 : 1);
  }
});
