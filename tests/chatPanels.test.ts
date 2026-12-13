import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  MAX_CHAT_PANES,
  activeChatPane,
  assignPaneSession,
  canonicalSessions,
  chatComposerHeight,
  clampWorkspaceWidth,
  focusChatPane,
  nextPaneKey,
  resizeChatSplit,
  splitSharedPane,
  chatPanes,
  closeChatPane,
  panelElementId,
  restoreChatLayout,
  selectPanelSession,
  splitChatPane,
  terminalChatMode,
  type ChatLayout,
} from '../src/chatPanels.ts';
import { dispatchComposerSend, getSlashItems } from '../src/app/domain/slashCommands.ts';
import { readSplitStore, readToolWidth, writeSplitStore } from '../src/next3/data/chatSplits.ts';

const initial = (): ChatLayout => ({ root: { kind: 'chat', key: 'main', session: 'a' }, active: 'main' });

test('un borrador largo reduce su altura al dividir el panel sin ocupar todo el chat', () => {
  assert.equal(chatComposerHeight(600, 800), 120);
  assert.equal(chatComposerHeight(600, 320), 80);
  assert.equal(chatComposerHeight(600, 160), 40);
  assert.equal(chatComposerHeight(24, 320), 24, 'el compositor vacío no crece innecesariamente');
  assert.equal(chatComposerHeight(600, 80), 28, 'conserva una línea de entrada en paneles pequeños');
});

test('el modo terminal se adapta tanto a divisiones estrechas como a divisiones bajas', () => {
  assert.equal(terminalChatMode(400, 800), true);
  assert.equal(terminalChatMode(900, 260), true);
  assert.equal(terminalChatMode(800, 700), false);
  assert.equal(terminalChatMode(560, 380), false);
});

test('divide en ambos ejes y cerrar un panel conserva los chats restantes', () => {
  let layout = splitChatPane(initial(), 'main', 'row', 'right', 'b');
  layout = splitChatPane(layout, 'right', 'column', 'bottom', 'c');
  assert.deepEqual(chatPanes(layout.root).map((p) => p.session), ['a', 'b', 'c']);
  assert.equal(layout.root.kind, 'split');
  assert.deepEqual(chatPanes(closeChatPane(layout, 'right').root).map((p) => p.session), ['a', 'c']);
  const closed = closeChatPane(layout, 'bottom');
  assert.equal(closed.active, 'main');
  assert.deepEqual(chatPanes(closed.root).map((p) => p.session), ['a', 'b']);
  assert.equal(chatPanes(layout.root).length, 3, 'cerrar no altera el árbol anterior');
});

test('seleccionar un chat ya abierto enfoca su panel y no duplica el compositor', () => {
  const layout = splitChatPane(initial(), 'main', 'row', 'right', 'b');
  const focused = selectPanelSession(layout, 'a');
  assert.equal(focused.active, 'main');
  assert.deepEqual(chatPanes(focused.root).map((p) => p.session), ['a', 'b']);
  const replaced = selectPanelSession(focused, 'c');
  assert.deepEqual(chatPanes(replaced.root).map((p) => p.session), ['c', 'b']);
});

test('un panel vacío permite abrir otra sesión sin reutilizar el chat vecino', () => {
  const layout = splitChatPane(initial(), 'main', 'column', 'empty', null);
  assert.deepEqual(chatPanes(layout.root).map((p) => p.session), ['a', null]);
  assert.deepEqual(chatPanes(selectPanelSession(layout, 'new').root).map((p) => p.session), ['a', 'new']);
  assert.equal(chatPanes(closeChatPane(initial(), 'main').root)[0].session, null);
});

test('restaurar elimina sesiones de otro proyecto, duplicados y divisiones dañadas', () => {
  const root = {
    kind: 'split',
    key: 's',
    direction: 'row',
    ratio: 200,
    first: { kind: 'chat', key: 'a', session: 'same' },
    second: {
      kind: 'split',
      key: 's2',
      direction: 'column',
      ratio: NaN,
      first: { kind: 'chat', key: 'b', session: 'same' },
      second: { kind: 'chat', key: 'c', session: 'foreign' },
    },
  };
  const layout = restoreChatLayout({ root, active: 'missing' }, new Set(['same']), null);
  assert.deepEqual(chatPanes(layout.root).map((p) => p.session), ['same', null, null]);
  assert.equal(layout.active, 'a');
  assert.equal(layout.root.kind === 'split' && layout.root.ratio, 80);
  assert.deepEqual(
    restoreChatLayout({ root: { kind: 'chat', key: '<script>', session: 'a' } }, new Set(['a']), 'a'),
    initial(),
  );
});

test('los controles pasivos tienen IDs propios; al activarlos vuelven al contexto existente', () => {
  assert.equal(panelElementId('left', 'composer', false), 'left--composer');
  assert.equal(panelElementId('right', 'composer', false), 'right--composer');
  assert.equal(panelElementId('right', 'composer', true), 'composer');
  assert.equal(panelElementId('right', 'permscope', true), 'permscope');
});

test('un comando de modelo abre su control local sin enviarse al agente ni tocar otro borrador', async () => {
  const drafts: Record<string, string> = { a: '/modelo', b: 'Borrador de otro panel' };
  const opened: string[] = [];
  const anchor = { id: 'anchor' };
  let backendCalls = 0;

  const sent = await dispatchComposerSend({
    sessionId: 'a',
    getDraft: (sid) => drafts[sid] ?? '',
    setDraft: (sid, val) => { drafts[sid] = val; },
    getChips: () => [],
    setChips: () => {},
    getSessionMeta: () => ({ effort: 'Medio', engine: 'claude' }),
    setSendError: () => {},
    pendingSends: new Set(),
    getSlashItems: (q) =>
      getSlashItems(q, {
        sessionId: 'a',
        isStreaming: false,
        onOpenModelMenu: (el) => {
          assert.equal(el, anchor);
          opened.push('a');
        },
        onOpenPermMenu: () => {},
        onStopStream: () => {},
        onInsertPrompt: () => {},
        onToggleFocus: () => {},
        onToggleConsole: () => {},
      }),
    getSlashAnchor: () => anchor,
    sendToBackend: async () => {
      backendCalls += 1;
      return { ok: true };
    },
    onToast: () => {},
  });

  assert.equal(sent, true);
  assert.equal(backendCalls, 0);
  assert.deepEqual(opened, ['a']);
  assert.equal(drafts.a, '');
  assert.equal(drafts.b, 'Borrador de otro panel');
});

test('el menú de barra conecta modelo y permisos con los controles reales de la sesión', () => {
  const calls: unknown[] = [];
  const anchor = { id: 'ctx' };
  const items = (q: string) =>
    getSlashItems(q, {
      sessionId: 'a',
      isStreaming: false,
      onOpenModelMenu: (el) => calls.push(['model', el]),
      onOpenPermMenu: (el) => calls.push(['permissions', el]),
      onStopStream: () => {},
      onInsertPrompt: () => {},
      onToggleFocus: () => {},
      onToggleConsole: () => {},
    });

  items('modelo')[0].fn(anchor);
  items('permisos')[0].fn(anchor);
  assert.deepEqual(calls, [['model', anchor], ['permissions', anchor]]);
  assert.equal(items('detener')[0].ok, false);
  assert(items('').some((item) => item.l === '/revisar'), 'conserva los comandos de conversación existentes');
});

test('cambiar de panel durante la apertura del transporte no desvía el mensaje ni el otro borrador', async () => {
  const drafts: Record<string, string> = { a: 'Mensaje A', b: 'Borrador B' };
  let activeSession = 'a';
  let release!: () => void;
  const opening = new Promise<string | null>((resolve) => {
    release = () => resolve('a');
  });
  const calls: unknown[][] = [];

  const sending = dispatchComposerSend({
    sessionId: 'a',
    getDraft: (sid) => drafts[sid] ?? '',
    setDraft: (sid, val) => { drafts[sid] = val; },
    getChips: () => [],
    setChips: () => {},
    getSessionMeta: () => ({ effort: 'Medio', engine: 'claude' }),
    setSendError: () => {},
    pendingSends: new Set(),
    ensureSession: () => opening,
    sendToBackend: async (targetSid, text, effort, attachments) => {
      calls.push([targetSid, text, effort, attachments]);
      return { ok: true };
    },
    onToast: () => {},
  });

  activeSession = 'b';
  release();
  await sending;

  assert.deepEqual(calls, [['a', 'Mensaje A', 'medium', []]]);
  assert.equal(drafts.a, '');
  assert.equal(drafts.b, 'Borrador B');
  assert.equal(activeSession, 'b');
});

// RF-08 · splits sobre sesiones canónicas.
test('RF-08: tres chats simultáneos con divisiones horizontal y vertical', () => {
  let layout = splitSharedPane(initial(), 'main', 'row');
  layout = assignPaneSession(layout, layout.active, 'b');
  layout = splitSharedPane(layout, layout.active, 'column');
  layout = assignPaneSession(layout, layout.active, 'c');
  assert.deepEqual(chatPanes(layout.root).map((p) => p.session), ['a', 'b', 'c']);
  assert.equal(layout.root.kind === 'split' && layout.root.direction, 'row');
  const inner = layout.root.kind === 'split' ? layout.root.second : null;
  assert.equal(inner?.kind === 'split' && inner.direction, 'column');
  assert.equal(new Set(chatPanes(layout.root).map((p) => p.key)).size, 3, 'claves únicas por panel');
});

test('RF-08: el mismo chat en dos paneles es una sola sesión canónica (un solo run)', () => {
  const layout = splitSharedPane(initial(), 'main', 'row');
  assert.deepEqual(chatPanes(layout.root).map((p) => p.session), ['a', 'a']);
  assert.deepEqual(canonicalSessions(layout), ['a'], 'no se crea ni duplica sesión');
  assert.equal(activeChatPane(layout).key, 'p1', 'el panel nuevo queda activo');
  assert.equal(focusChatPane(layout, 'main').active, 'main');
  assert.equal(focusChatPane(layout, 'missing'), layout, 'enfocar un panel inexistente no cambia nada');
});

test('RF-08: cerrar un panel con el mismo chat conserva la sesión en el otro', () => {
  const layout = splitSharedPane(initial(), 'main', 'column');
  const closed = closeChatPane(layout, 'p1');
  assert.deepEqual(canonicalSessions(closed), ['a']);
  assert.equal(closed.active, 'main');
});

test('RF-08: redimensionar acota la proporción y no toca otras divisiones', () => {
  let layout = splitSharedPane(initial(), 'main', 'row');
  layout = splitSharedPane(layout, 'p1', 'column');
  const outer = layout.root.key;
  const resized = resizeChatSplit(layout, outer, 95);
  assert.equal(resized.root.kind === 'split' && resized.root.ratio, 80);
  assert.equal(resizeChatSplit(layout, outer, 5).root.kind === 'split' && (resizeChatSplit(layout, outer, 5).root as any).ratio, 20);
  assert.equal(resizeChatSplit(layout, outer, NaN), layout);
  const inner = resized.root.kind === 'split' ? resized.root.second : null;
  assert.equal(inner?.kind === 'split' && inner.ratio, 50);
});

test('RF-08: el tope de paneles impide divisiones ilimitadas y las claves no colisionan', () => {
  let layout = initial();
  for (let i = 0; i < 10; i++) layout = splitSharedPane(layout, layout.active, i % 2 ? 'row' : 'column');
  assert.equal(chatPanes(layout.root).length, MAX_CHAT_PANES);
  assert.ok(!chatPanes(layout.root).some((p) => p.key === nextPaneKey(layout)));
});

test('RF-08: asignar sesión a un panel permite repetirla y enfoca ese panel', () => {
  const layout = splitChatPane(initial(), 'main', 'row', 'right', 'b');
  const moved = assignPaneSession(focusChatPane(layout, 'main'), 'right', 'a');
  assert.deepEqual(chatPanes(moved.root).map((p) => p.session), ['a', 'a']);
  assert.equal(moved.active, 'right');
  assert.equal(assignPaneSession(layout, 'nope', 'z'), layout);
});

test('RF-08: restaurar en modo compartido conserva el mismo chat en dos paneles y valida lo demás', () => {
  const saved = JSON.parse(JSON.stringify(splitSharedPane(initial(), 'main', 'row')));
  const restored = restoreChatLayout(saved, new Set(['a']), null, { shared: true });
  assert.deepEqual(restored, saved);
  assert.deepEqual(chatPanes(restoreChatLayout(saved, new Set(['a']), null).root).map((p) => p.session), ['a', null], 'sin modo compartido sigue deduplicando');
  assert.deepEqual(chatPanes(restoreChatLayout(saved, new Set(['x']), 'x', { shared: true }).root).map((p) => p.session), [null, null], 'sesión ajena descartada');
  const many: any = { kind: 'chat', key: 'k0', session: 'a' };
  let tree: any = many;
  for (let i = 1; i <= MAX_CHAT_PANES; i++) tree = { kind: 'split', key: 's' + i, direction: 'row', ratio: 50, first: tree, second: { kind: 'chat', key: 'k' + i, session: 'a' } };
  assert.equal(chatPanes(restoreChatLayout({ root: tree, active: 'k0' }, new Set(['a']), 'a', { shared: true }).root).length, 1, 'un layout con demasiados paneles vuelve al panel único');
});

test('RF-08: el almacén de splits ignora contenido dañado o ajeno', () => {
  assert.deepEqual(readSplitStore(null), {});
  assert.deepEqual(readSplitStore('{no json'), {});
  assert.deepEqual(readSplitStore(JSON.stringify({ v: 2, projects: { a: 1 } })), {});
  assert.deepEqual(readSplitStore(JSON.stringify({ v: 1, projects: [] })), {});
  const layout = splitSharedPane(initial(), 'main', 'row');
  assert.deepEqual(readSplitStore(writeSplitStore({ fil: layout })), { fil: layout });
});

test('UX-39: el ancho del chat junto a una herramienta se acota y se lee con seguridad', () => {
  assert.equal(clampWorkspaceWidth(100, 1200), 300);
  assert.equal(clampWorkspaceWidth(1100, 1200), 840);
  assert.equal(clampWorkspaceWidth(500, 1200), 500);
  assert.equal(clampWorkspaceWidth(NaN, 1200), 300);
  assert.equal(clampWorkspaceWidth(500, 400), 300, 'en ventanas estrechas el chat conserva su mínimo');
  assert.equal(readToolWidth('420'), 420);
  assert.equal(readToolWidth('abc'), null);
  assert.equal(readToolWidth(null), null);
  assert.equal(readToolWidth('-5'), null);
});
