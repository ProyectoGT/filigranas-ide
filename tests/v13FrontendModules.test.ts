import test from 'node:test';
import assert from 'node:assert/strict';

import { cursorPositionForTarget, QA_CURSOR_HOTSPOT, QA_CURSOR_SIZE_PX, resolveQaCursorSpec } from '../src/qaCursor.ts';
import {
  compactBlocksForSend,
  insertBlockAtCaret,
  moveBlock,
  removeBlock,
  validateBlocksForAdapter,
} from '../src/orderedComposer.ts';
import { groupChatByTurns } from '../src/chatTurnCards.ts';

test('QA-03: cursor guante SVG mantiene tamaño 56px, puño marcado, hotspot, overlay no intrusivo y respeta Calma/reduced-motion', () => {
  assert.ok(QA_CURSOR_SIZE_PX >= 48 && QA_CURSOR_SIZE_PX <= 64);
  const active = resolveQaCursorSpec('moving');
  assert.equal(active.visible, true);
  assert.equal(active.animated, true);
  assert.equal(active.pointerEvents, 'none');
  assert.ok(active.svg.includes('<svg') && active.svg.includes('#1F2328') && active.svg.includes('#303734'));

  // Calma y reduced-motion desactivan animación sin ocultar el cursor.
  assert.equal(resolveQaCursorSpec('moving', { calmMode: true }).animated, false);
  assert.equal(resolveQaCursorSpec('clicking', { reducedMotion: true }).animated, false);

  // Cuando el usuario toma el control, el cursor de agente se oculta.
  assert.equal(resolveQaCursorSpec('user_control').visible, false);
  assert.equal(resolveQaCursorSpec('hidden').visible, false);

  const pos = cursorPositionForTarget(120, 80);
  assert.deepEqual(pos, { left: 120 - QA_CURSOR_HOTSPOT.x, top: 80 - QA_CURSOR_HOTSPOT.y });
});

test('CH-01..02: insertar imagen en el cursor conserva saltos de línea y bloquea adaptadores sin visión sin perder borrador', () => {
  const initial = [{ kind: 'text' as const, text: 'Arriba\n\nAbajo' }];
  const withImg1 = insertBlockAtCaret(initial, 0, 'Arriba\n'.length, {
    kind: 'file',
    name: 'captura-1.png',
    data: 'AAAA',
  });
  assert.equal(withImg1.length, 3);
  assert.deepEqual(withImg1[0], { kind: 'text', text: 'Arriba\n' });
  assert.equal(withImg1[1].kind, 'file');
  assert.deepEqual(withImg1[2], { kind: 'text', text: '\nAbajo' });

  // Mover y borrar bloques funciona y vuelve a unir texto contiguo.
  const moved = moveBlock(withImg1, 1, 2);
  assert.equal(moved[2].kind, 'file');
  const restored = removeBlock(withImg1, 1);
  assert.deepEqual(restored, initial);

  // Bloqueo explícito cuando el adaptador no admite visión, sin mutar el borrador.
  const noVision = validateBlocksForAdapter(withImg1, { vision: false, interleavedImages: false, steer: false });
  assert.equal(noVision.ok, false);
  if (!noVision.ok) assert.equal(noVision.code, 'adapter_no_vision');
  assert.equal(withImg1.length, 3);

  const withVision = validateBlocksForAdapter(withImg1, { vision: true, interleavedImages: true, steer: true });
  assert.equal(withVision.ok, true);
  assert.equal(compactBlocksForSend(withImg1).length, 3);
});

test('UI-01: agrupa por turno/agente, pliega logs largos y mantiene errores y permisos siempre visibles', () => {
  const longLog = Array.from({ length: 12 }, (_, i) => `linea ${i + 1}`).join('\n');
  const groups = groupChatByTurns([
    { id: '1', turnId: 't1', agent: 'codex', kind: 'tool', title: 'cargo test', text: longLog },
    { id: '2', turnId: 't1', agent: 'codex', kind: 'error', title: 'Error', text: longLog },
    { id: '3', turnId: 't1', agent: 'codex', kind: 'permission', title: 'Permiso', text: 'Ejecutar git push' },
    { id: '4', turnId: 't2', agent: 'claude', kind: 'assistant', text: 'Listo.' },
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].cards.length, 3);
  assert.equal(groups[0].cards[0].collapsed, true);
  assert.equal(groups[0].cards[1].collapsed, false);
  assert.equal(groups[0].cards[1].pinnedVisible, true);
  assert.equal(groups[0].cards[2].collapsed, false);
  assert.equal(groups[0].cards[2].pinnedVisible, true);
  assert.equal(groups[1].cards[0].collapsed, false);
});
