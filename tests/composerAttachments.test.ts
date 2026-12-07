import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validarAdjuntos } from '../src/composerAttachments.ts';
import { attachmentEcho, splitAttachments } from '../src/chatAttachments.ts';
import { dispatchComposerSend, type ComposerChip } from '../src/app/domain/slashCommands.ts';

const image = (size = 100) => ({ name: 'captura.png', size, type: 'image/png' });

test('adjuntos del compositor: admite una imagen sola y aplica los límites del backend', () => {
  assert.doesNotThrow(() => validarAdjuntos([], [image()]));
  assert.throws(() => validarAdjuntos([], [image(5_000_001)]), /5 MB/);
  assert.throws(() => validarAdjuntos([], [{ name: 'datos.bin', size: 10 * 1024 * 1024 + 1, type: '' }]), /10 MiB/);
  assert.throws(() => validarAdjuntos([], [{ name: 'foto.heic', size: 100, type: 'image/heic' }]), /PNG/);
  assert.throws(() => validarAdjuntos(Array.from({ length: 8 }, () => ({ attachment: {}, bytes: 100 })), [image()]), /8 adjuntos/);
  assert.throws(() => validarAdjuntos([{ attachment: {}, bytes: 20 * 1024 * 1024 }], [image()]), /20 MiB/);
  // Las referencias a archivos del proyecto no cuentan como archivos subidos.
  assert.doesNotThrow(() => validarAdjuntos(Array.from({ length: 12 }, () => ({})), [image()]));
});

function composerHarness(fail = false, sid = 's1', ensureFail = false) {
  const attachment = { kind: 'file' as const, name: 'captura.png', data: 'aGVsbG8=' };
  const chip: ComposerChip = { label: 'captura.png', bytes: 5, kind: 'image', attachment };
  const drafts: Record<string, string> = { [sid]: '' };
  const chipsBy: Record<string, ComposerChip[]> = { [sid]: [chip] };
  const sendErr: Record<string, boolean> = {};
  const pendingSends = new Set<string>();
  const calls: unknown[][] = [];

  const send = () =>
    dispatchComposerSend({
      sessionId: sid,
      getDraft: (id) => drafts[id] ?? '',
      setDraft: (id, val) => { drafts[id] = val; },
      getChips: (id) => chipsBy[id] ?? [],
      setChips: (id, next) => { chipsBy[id] = next; },
      getSessionMeta: () => ({ effort: 'Medio', engine: 'claude' }),
      setSendError: (id, err) => { sendErr[id] = err; },
      pendingSends,
      ensureSession: ensureFail ? async () => null : async (id) => id,
      sendToBackend: async (_target, text, effort, attachments, blocks) => {
        calls.push([text, effort, null, attachments, blocks]);
        return fail ? { ok: false, error: 'Sin conexión' } : { ok: true };
      },
      onToast: () => {},
    });

  return { drafts, chipsBy, sendErr, pendingSends, attachment, chip, calls, send };
}

test('una imagen sin texto viaja como bytes al proveedor y se retira del borrador', async () => {
  const c = composerHarness();
  await c.send();
  assert.deepEqual(c.calls, [['', 'medium', null, [c.attachment], [c.attachment]]]);
  assert.deepEqual(c.chipsBy.s1, []);
  assert.deepEqual(splitAttachments(attachmentEcho('', [c.attachment])).attachments, [
    { kind: 'image', name: 'captura.png' },
  ]);
});

test('un envío fallido conserva la imagen para reintentar', async () => {
  const c = composerHarness(true);
  await c.send();
  assert.deepEqual(c.chipsBy.s1, [c.chip]);
  assert.equal(c.sendErr.s1, true);
});

test('un fallo al crear una sesión conserva el adjunto en su borrador original', async () => {
  const c = composerHarness(false, 'n1', true);
  await c.send();
  assert.deepEqual(c.chipsBy.n1, [c.chip]);
  assert.equal(c.calls.length, 0);
});

test('el texto con tokens viaja con las referencias en su sitio y no se envía vacío ni dos veces', async () => {
  const attachment = { kind: 'file' as const, name: 'captura.png', data: 'aGVsbG8=' };
  const chip: ComposerChip = { label: 'captura.png', bytes: 5, kind: 'image', ref: 1, attachment };
  const drafts: Record<string, string> = { s1: 'mira [Imagen 1] y corrige' };
  const chipsBy: Record<string, ComposerChip[]> = { s1: [chip] };
  const pendingSends = new Set<string>();
  const calls: unknown[][] = [];
  let release!: () => void;

  const send = () =>
    dispatchComposerSend({
      sessionId: 's1',
      getDraft: (id) => drafts[id] ?? '',
      setDraft: (id, val) => { drafts[id] = val; },
      getChips: (id) => chipsBy[id] ?? [],
      setChips: (id, next) => { chipsBy[id] = next; },
      getSessionMeta: () => ({ effort: 'Medio', engine: 'claude' }),
      setSendError: () => {},
      pendingSends,
      sendToBackend: (_target, text, effort, attachments) => {
        calls.push([text, effort, null, attachments]);
        return new Promise((resolve) => {
          release = () => resolve({ ok: true });
        });
      },
      onToast: () => {},
    });

  const first = send();
  const second = send();
  await second;
  release();
  await first;

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'mira [Imagen 1: captura.png] y corrige');
  assert.deepEqual(calls[0][3], [attachment]);

  // Un borrador vacío o de solo espacios no se envía.
  drafts.s1 = '   ';
  await send();
  assert.equal(calls.length, 1);
});

test('el envío real entrega bloques texto-imagen-texto y restaura el mismo documento tras fallo', async () => {
  for (const fail of [false, true]) {
    const c = composerHarness(fail);
    c.chipsBy.s1 = [{ ...c.chip, kind: 'image', ref: 1 }];
    c.drafts.s1 = 'antes [Imagen 1]\n\ndespués';
    await c.send();
    assert.deepEqual(c.calls[0][4], [
      { kind: 'text', text: 'antes [Imagen 1: captura.png]' },
      c.attachment,
      { kind: 'text', text: '\n\ndespués' },
    ]);
    assert.equal(c.drafts.s1, fail ? 'antes [Imagen 1]\n\ndespués' : '');
    assert.equal(c.chipsBy.s1.length, fail ? 1 : 0);
  }
});
