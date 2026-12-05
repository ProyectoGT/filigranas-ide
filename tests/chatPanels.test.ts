import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { chatComposerHeight, chatPanes, closeChatPane, mapChatNodes, panelElementId, restoreChatLayout, selectPanelSession, splitChatPane, terminalChatMode, type ChatLayout } from '../src/chatPanels.ts';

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
  const root = { kind: 'split', key: 's', direction: 'row', ratio: 200,
    first: { kind: 'chat', key: 'a', session: 'same' },
    second: { kind: 'split', key: 's2', direction: 'column', ratio: NaN,
      first: { kind: 'chat', key: 'b', session: 'same' }, second: { kind: 'chat', key: 'c', session: 'foreign' } } };
  const layout = restoreChatLayout({ root, active: 'missing' }, new Set(['same']), null);
  assert.deepEqual(chatPanes(layout.root).map((p) => p.session), ['same', null, null]);
  assert.equal(layout.active, 'a');
  assert.equal(layout.root.kind === 'split' && layout.root.ratio, 80);
  assert.deepEqual(restoreChatLayout({ root: { kind: 'chat', key: '<script>', session: 'a' } }, new Set(['a']), 'a'), initial());
});

test('los controles pasivos tienen IDs propios; al activarlos vuelven al contexto existente', () => {
  assert.equal(panelElementId('left', 'composer', false), 'left--composer');
  assert.equal(panelElementId('right', 'composer', false), 'right--composer');
  assert.equal(panelElementId('right', 'composer', true), 'composer');
  assert.equal(panelElementId('right', 'permscope', true), 'permscope');
});

const bridge = readFileSync(new URL('../src/puente/workbench.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('un comando de modelo abre su control local sin enviarse al agente ni tocar otro borrador', async () => {
  const source = bridge.slice(bridge.indexOf('async function send()'), bridge.indexOf('\n\n  window.stopStream')).replace(/;\s*$/, '');
  const S: any = { session: 'a', sessions: { a: {} }, drafts: { a: '/modelo', b: 'Borrador de otro panel' } };
  const opened: string[] = [], anchor = {};
  const window = { slashItems: () => [{ l: '/modelo', ok: true, fn: (el: unknown) => { assert.equal(el, anchor); opened.push(S.session); } }] };
  const factory = new Function('S', 'window', 'document', 'render', `return (${stripTypeScriptTypes(source)});`);
  await factory(S, window, { querySelector: () => anchor }, () => {})();
  assert.deepEqual(opened, ['a']);
  assert.equal(S.drafts.a, '');
  assert.equal(S.drafts.b, 'Borrador de otro panel');
});

test('el menú de barra conecta modelo y permisos con los controles reales de la sesión', () => {
  const artifact = readFileSync(new URL('../public/contraluz/especimen.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const source = artifact.slice(artifact.indexOf('function slashItems('), artifact.indexOf('\nfunction onComposerInput'));
  const calls: unknown[] = [], anchor = {};
  const factory = new Function('sess', 'norm', 'prov', 'ACT', 'S', 'stopStream', `return (${source});`);
  const items = factory(() => ({ id: 'a', provider: 'claude', kind: 'direct' }), (s: string) => s.toLowerCase(), () => ({ efforts: ['Medio'], name: 'Claude' }), { modelmenu: (el: unknown) => calls.push(['model', el]), permmenu: (el: unknown) => calls.push(['permissions', el]) }, { streams: {} }, () => {});
  items('modelo')[0].fn(anchor);
  items('permisos')[0].fn(anchor);
  assert.deepEqual(calls, [['model', anchor], ['permissions', anchor]]);
  assert.equal(items('detener')[0].ok, false);
  assert(items('').some((item: any) => item.l === '/revisar'), 'conserva los comandos de conversación existentes');
});

test('cambiar de panel durante la apertura del transporte no desvía el mensaje ni el otro borrador', async () => {
  const source = bridge.slice(bridge.indexOf('async function send()'), bridge.indexOf('\n\n  window.stopStream')).replace(/;\s*$/, '');
  const S: any = { session: 'a', sessions: { a: { effort: 'Medio' }, b: { effort: 'Alto' } }, drafts: { a: 'Mensaje A', b: 'Borrador B' }, chipsBy: { a: [], b: [] }, sugg: {}, improve: {}, sendErr: {}, scroll: {}, tail: {} };
  let release!: () => void, ready = false;
  const opened = new Promise<void>((resolve) => { release = () => { ready = true; resolve(); }; });
  const calls: unknown[][] = [];
  const conversation = { e: {}, enviar: async (...args: unknown[]) => { calls.push(args); } };
  const factory = new Function('S', 'conReferencias', 'enviando', 'EGG', 'toast', 'render', 'crearReal', 'conv', 'asegurar', 'ESFUERZO', `return (${stripTypeScriptTypes(source)});`);
  const send = factory(S, (text: string) => ({ text, attachments: [] }), new Set<string>(), { sends: {} }, () => {}, () => {}, assert.fail, (sid: string) => sid === 'a' && ready ? conversation : null, () => opened, { Medio: 'medium' });
  const sending = send();
  S.session = 'b';
  release(); await sending;
  assert.deepEqual(calls, [['Mensaje A', 'medium', null, []]]);
  assert.equal(S.drafts.b, 'Borrador B');
  assert.equal(S.session, 'b');
});

test('crear una sesión desde un panel conserva el foco del otro panel y actualiza la referencia', async () => {
  const source = bridge.slice(bridge.indexOf('async function crearReal('), bridge.indexOf('\nconst ESFUERZO'));
  const S: any = { session: 'n1', sessions: { n1: { project: 'p', provider: 'claude', kind: 'direct' }, b: {} }, drafts: { n1: 'A', b: 'B' }, lastSession: { p: 'n1' } };
  let complete!: (value: any) => void;
  const creating = new Promise((resolve) => { complete = resolve; });
  let replaced: unknown[] = [];
  const factory = new Function('S', 'M', 'sesionesApi', 'toast', 'chats', 'recargarCatalogo', 'idSesion', 'aplicarOpcionesIniciales', 'asegurar', 'window', `return (${stripTypeScriptTypes(source)});`);
  const create = factory(S, { ruta: new Map([['p', '/repo']]) }, { create: () => creating }, () => {}, {}, async () => {}, (id: number) => `c${id}`, async () => {}, async () => {}, { replacePanelSession: (...args: unknown[]) => { replaced = args; } });
  const pending = create('n1');
  S.session = 'b'; S.lastSession.p = 'b';
  complete({ id: 12 });
  assert.equal(await pending, 'c12');
  assert.equal(S.session, 'b');
  assert.equal(S.lastSession.p, 'b');
  assert.deepEqual(replaced, ['n1', 'c12']);
  assert.equal(S.drafts.c12, 'A');
  assert.equal(S.drafts.b, 'B');
});

test('cada tarjeta de permiso responde a su propia conversación y alcance', async () => {
  const source = bridge.slice(bridge.indexOf('  const responder = '), bridge.indexOf('\n  ACT.permallow'));
  const S: any = { session: 'b', perms: {
    a: { requestId: 'request-a', conv: 'conv-a', session: 'a', scopeSel: 'once' },
    b: { requestId: 'request-b', conv: 'conv-b', session: 'b', scopeSel: 'once' },
  } };
  const calls: unknown[][] = [];
  const convs = new Map(['a', 'b'].map((sid) => [sid, { id: `conv-${sid}`, e: { pendientes: [] }, responder: async (...args: unknown[]) => { calls.push([sid, ...args]); } }]));
  const factory = new Function('S', 'convs', 'resueltos', 'volcar', 'pintarPronto', 'hhmm', `${stripTypeScriptTypes(source)}; return responder;`);
  const respond = factory(S, convs, new Map(), () => {}, () => {}, () => '12:00');
  const card = (sid: string, value: string) => ({ closest: () => ({ dataset: { perm: sid }, querySelector: () => ({ value }) }) });
  respond(card('a', 'session'), (scope: string) => scope === 'session' ? 'acceptForSession' : 'accept');
  respond(card('b', 'once'), () => 'decline');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [['a', 'request-a', 'acceptForSession'], ['b', 'request-b', 'decline']]);
  assert.equal(S.perms.a.scopeSel, 'session');
  assert.equal(S.perms.b.scopeSel, 'once');
});

test('una sesión cuyo padre ya no está en el catálogo puede mostrarse en un panel', () => {
  const artifact = readFileSync(new URL('../public/contraluz/especimen.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const source = artifact.slice(artifact.indexOf('function renderThreadSurface('), artifact.indexOf('\nconst composerH'));
  const factory = new Function('S', 'proj', 'WATERMARK', 'esc', 'plogo', 'prov', 'modelName', 'icon', 'renderComposer', `return (${source});`);
  const render = factory({ threads: {}, sessions: {}, unseen: {} }, () => ({ name: 'Proyecto' }), '', (s: string) => s, () => '', () => ({ name: 'Codex' }), () => 'Modelo', () => '', () => '<textarea></textarea>');
  const html = render({ id: 'a', title: 'Chat conservado', kind: 'direct', provider: 'codex', parent: 'missing' }, {});
  assert.match(html, /Chat conservado/);
  assert.match(html, /<textarea>/);
  assert.doesNotMatch(html, /Hija de/);
});

test('el marcado real de las divisiones anidadas no hereda las reglas de las filas del lateral', () => {
  const source = readFileSync(new URL('../src/puente/paneles.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/^import .*$/gm, '').replace('export function montarPaneles', 'function montarPaneles');
  const S: any = { dest: 'workbench', project: 'p', session: 'a', sessions: Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { id, title: id, project: 'p' }])), archived: {}, lastSession: {}, unread: {} };
  const before: (() => void)[] = [], ACT: any = {};
  const document = { addEventListener() {}, createElement: () => ({ innerHTML: '', content: { querySelectorAll: () => [], querySelector: () => null } }) };
  const window: any = { autosize() {}, addEventListener() {}, trayOf: () => ({}), renderThreadSurface: (s: any) => `<div class="surface">${s.title}</div>`, renderTray: () => '' };
  const helpers = { chatComposerHeight, chatPanes, closeChatPane, mapChatNodes, panelElementId, restoreChatLayout, selectPanelSession, splitChatPane };
  let serial = 0;
  const values: Record<string, unknown> = { ...helpers, objetivoDe: () => null, S, ACT, document, window, PROJECTS: [{ id: 'p', ruta: '/repo' }], localStorage: { getItem: () => null, setItem() {} }, alPintar: (f: () => void) => before.push(f), trasPintar() {}, pintarPronto() {}, esc: (s: string) => s, icon: () => '', crypto: { randomUUID: () => `pane-${++serial}` }, render: () => before.forEach((f) => f()) };
  new Function(...Object.keys(values), `${stripTypeScriptTypes(source)}; montarPaneles();`)(...Object.values(values));
  before.forEach((f) => f());
  ACT.chatsplit({ dataset: { direction: 'row' } });
  ACT.chatsplit({ dataset: { direction: 'column' } });
  const html = window.renderThreadSurface(null, {});
  const classes = [...html.matchAll(/class="(chat-split [^"]+)"/g)].map((m) => m[1].split(' '));
  assert.equal(classes.length, 2);
  for (const list of classes) {
    assert(!list.includes('row'), 'row centra los hijos y aplica los márgenes de una fila del lateral');
    assert(!list.includes('column'));
  }
  assert.match(html, /chat-split-row/);
  assert.match(html, /chat-split-column/);
  assert.equal((html.match(/data-chat-panel=/g) ?? []).length, 3);
});
