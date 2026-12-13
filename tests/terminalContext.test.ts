// FE-02: los terminales pertenecen a proyecto + sesión; navegar no los mata ni los mezcla.
import { registerHooks } from 'node:module';
import { relative, sep } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url));
const f: any = (globalThis as any).fixture = {
  appState: { sessions: {} as any },
  opens: [] as any[],
  writes: [] as any[],
  resizes: [] as any[],
  closes: [] as number[],
  inputs: [] as ((d: string) => void)[],
  channels: [] as any[],
  writelns: [] as string[],
  terms: [] as any[],
  roDisconnects: 0,
  subDisposes: 0,
  termDisposes: 0,
  cssVars: {} as Record<string, string>,
  nextOpenPromise: null as Promise<number> | null,
  rejectWrite: false,
  rejectResize: false,
  rejectClose: false,
};
const g: any = globalThis;
g.window = globalThis;
g.document = { createElement: () => ({ className: '', clientWidth: 100, clientHeight: 100 }), documentElement: {} };
g.getComputedStyle = () => ({ getPropertyValue: (name: string) => f.cssVars[name] ?? '' });
g.ResizeObserver = class { observe() {} disconnect() { f.roDisconnects++; } };
g.requestAnimationFrame = () => 0;
const stub = new Map<string, string>([
  ['src/app/store.ts', 'export const appState=globalThis.fixture.appState;'],
  ['src/ipc.ts', `const f=globalThis.fixture;export const pty={
    open:async(p,s,_cols,_rows,ch)=>{f.opens.push({project:p,session:s});f.channels.push(ch);if(f.nextOpenPromise){const pr=f.nextOpenPromise;f.nextOpenPromise=null;return await pr;}return f.opens.length;},
    close:async(id)=>{f.closes.push(id);if(f.rejectClose)throw new Error('close failed');},
    resize:async(id,cols,rows)=>{f.resizes.push({id,cols,rows});if(f.rejectResize)throw new Error('resize failed');},
    write:async(id,data)=>{f.writes.push({id,data});if(f.rejectWrite)throw new Error('write failed');}
  };`],
  ['@tauri-apps/api/core', 'export class Channel{onmessage=null;}'],
  ['@xterm/addon-fit', 'export class FitAddon{fit(){}}'],
  ['@xterm/xterm', `export class Terminal{
    cols=80;rows=24;options;
    constructor(opts){this.options={...(opts||{})};globalThis.fixture.terms.push(this);}
    loadAddon(){}open(){}write(){}
    writeln(line){globalThis.fixture.writelns.push(String(line));}
    onData(cb){globalThis.fixture.inputs.push(cb);return{dispose(){globalThis.fixture.subDisposes++;}};}
    dispose(){globalThis.fixture.termDisposes++;}
  }`],
]);
registerHooks({ resolve(spec, ctx, next) {
  if (spec.endsWith('.css')) return { url: 'data:text/javascript,export{}', shortCircuit: true };
  let key = spec, url: URL | undefined;
  if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
    url = new URL(spec, ctx.parentURL); let p = fileURLToPath(url);
    if (!existsSync(p) && existsSync(p + '.ts')) { p += '.ts'; url = pathToFileURL(p); }
    key = relative(root, p).split(sep).join('/');
  }
  if (stub.has(key)) return { url: 'data:text/javascript,' + encodeURIComponent(stub.get(key)!), shortCircuit: true };
  if (url) return { url: url.href, shortCircuit: true };
  return next(spec, ctx);
} });
const { installTerminals } = await import('../src/next3/ui/terminals.ts');
installTerminals();
const T = g.__filTerm;
const tick = () => new Promise((r) => setTimeout(r, 20));

f.appState.sessions = { '7': { worktree: '/wt/a-7' }, '8': { worktree: '/wt/a-8' }, '9': { worktree: null } };

test('A -> B -> A recupera el mismo terminal de A sin matar su PTY', async () => {
  const hostA = T.host('/p/A', '', '1a'); await tick();
  const hostB = T.host('/p/B', '', '1a'); await tick();
  assert.notEqual(hostA, hostB);
  assert.deepEqual(f.opens.map((o: any) => o.project), ['/p/A', '/p/B']);
  assert.equal(T.host('/p/A', '', '1a'), hostA);
  assert.equal(f.opens.length, 2);
  assert.deepEqual(f.closes, []);
});

test('retain de un contexto no cierra los terminales de otros contextos', async () => {
  T.host('/p/B', '', '2a'); await tick();
  T.retain('/p/B', '', ['1a']);
  await tick();
  assert.equal(f.closes.length, 1);
  assert.equal(f.opens[f.opens.length - 1].project, '/p/B');
});

test('sesiones con worktree abren su sesión; sin worktree, el proyecto; el cwd es visible', async () => {
  f.opens.length = 0;
  const h7 = T.host('/p/A', '7', '1a'), h8 = T.host('/p/A', '8', '1a'), h9 = T.host('/p/A', '9', '1a'); await tick();
  assert.equal(new Set([h7, h8, h9]).size, 3);
  assert.deepEqual(f.opens, [{ project: '/p/A', session: 7 }, { project: '/p/A', session: 8 }, { project: '/p/A', session: null }]);
  assert.equal(T.cwd('/p/A', '7'), '/wt/a-7');
  assert.equal(T.cwd('/p/A', '9'), '/p/A');
});

test('el input va al PTY del terminal que lo recibe', async () => {
  f.opens.length = 0; f.inputs.length = 0; f.writes.length = 0;
  T.host('/p/C', '', 'x'); T.host('/p/D', '', 'x'); await tick();
  const [ptyC, ptyD] = [1, 2];
  f.inputs[1]('ls');
  assert.deepEqual(f.writes, [{ id: ptyD, data: 'ls' }]);
  f.inputs[0]('pwd');
  assert.equal(f.writes[1].id, ptyC);
});

test('el parche pasa el contexto (proyecto + sesión) al registro y no comparte pestañas entre contextos', () => {
  const src = readFileSync(root + 'src/next3/patches/patches.ts', 'utf8');
  assert.match(src, /__filTerm\.host\(C\.project,C\.session,/);
  assert.match(src, /__filTerm\.retain\(C\.project,C\.session,/);
  assert.match(src, /function S\(\)/);
  assert.equal(/\bst\./.test(src.replace(/var st=S\(\)/, '')), false);
});

test('CA-10: retain durante pty.open en vuelo cierra PTY tardío, desconecta ResizeObserver y desecha Terminal sin registrar onData', async () => {
  let resolveOpen!: (id: number) => void;
  f.nextOpenPromise = new Promise<number>((r) => { resolveOpen = r; });
  const roBefore = f.roDisconnects;
  const termBefore = f.termDisposes;
  const inputsBefore = f.inputs.length;
  f.closes.length = 0;

  T.host('/p/INFLIGHT', '', 'p1');
  await tick();
  // pty.open sigue pendiente; eliminamos el panel ahora
  T.retain('/p/INFLIGHT', '', []);
  assert.equal(f.roDisconnects, roBefore + 1, 'ResizeObserver debe desconectarse al desechar durante pty.open');
  assert.equal(f.termDisposes, termBefore + 1, 'Terminal debe desecharse al cerrar durante pty.open');

  // Resuelve pty.open tarde
  resolveOpen(777);
  await tick();
  assert.deepEqual(f.closes, [777], 'PTY tardío debe cerrarse al resolver');
  assert.equal(f.inputs.length, inputsBefore, 'no debe registrar term.onData tras disposed');
});

test('RF-16: evento exit del canal limpia ptyId, avisa en terminal, bloquea pty.write y evita doble pty.close', async () => {
  f.channels.length = 0;
  f.writelns.length = 0;
  f.writes.length = 0;
  f.closes.length = 0;
  f.inputs.length = 0;

  T.host('/p/EXIT', '', 'e1');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  const onData = f.inputs[f.inputs.length - 1];
  assert.ok(ch && typeof ch.onmessage === 'function');

  ch.onmessage({ kind: 'exit', code: 137 });
  assert.ok(f.writelns.some((l: string) => /termin/i.test(l) && /137/.test(l)), 'debe informar del fin de proceso con código');

  onData('echo dead');
  assert.deepEqual(f.writes, [], 'no debe escribir a un PTY ya terminado');

  T.retain('/p/EXIT', '', []);
  await tick();
  assert.deepEqual(f.closes, [], 'no debe llamar pty.close sobre un PTY ya cerrado por exit');
});

test('UX-34: cambios en data-theme/data-fil actualizan term.options.theme y desconectan MutationObserver al desechar', async () => {
  let moCb: (() => void) | null = null;
  let moDisconnected = 0;
  let moObservedOpts: any = null;
  g.MutationObserver = class {
    constructor(cb: () => void) { moCb = cb; }
    observe(_target: any, opts: any) { moObservedOpts = opts; }
    disconnect() { moDisconnected++; }
  };
  try {
    f.cssVars = { '--ink': '#1c1b19', '--acc': '#3d43b8', '--tint': '#ebe7df' };
    T.host('/p/THEME', '', 't1');
    await tick();
    const term = f.terms[f.terms.length - 1];
    assert.equal(term.options.theme.foreground, '#1c1b19');
    assert.ok(moCb, 'debe registrar MutationObserver cuando está disponible');
    assert.deepEqual(moObservedOpts?.attributeFilter?.slice().sort(), ['data-fil', 'data-theme']);

    f.cssVars = { '--ink': '#ededed', '--acc': '#a9c6ae', '--tint': '#1a1a1a' };
    moCb!();
    assert.deepEqual(term.options.theme, {
      background: '#00000000',
      foreground: '#ededed',
      cursor: '#a9c6ae',
      selectionBackground: '#1a1a1a',
    });

    T.retain('/p/THEME', '', []);
    assert.equal(moDisconnected, 1, 'MutationObserver debe desconectarse al desechar');
  } finally {
    delete g.MutationObserver;
    f.cssVars = {};
  }
});

test('robustez: sesión no numérica con worktree pasa null, resincroniza resize tras abrir y absorbe rechazos IPC', async () => {
  f.appState.sessions['bad-id'] = { worktree: '/wt/bad' };
  f.opens.length = 0;
  f.resizes.length = 0;
  f.inputs.length = 0;

  T.host('/p/ROBUST', 'bad-id', 'r1');
  await tick();
  assert.equal(f.opens[0].session, null, 'sesión no finita debe pasar null en lugar de NaN');
  assert.ok(f.resizes.length >= 1, 'debe resincronizar pty.resize tras obtener ptyId');

  // Rechazos IPC en write/close no deben generar unhandledRejection
  f.rejectWrite = true;
  f.rejectClose = true;
  try {
    const onData = f.inputs[f.inputs.length - 1];
    onData('ls');
    T.retain('/p/ROBUST', 'bad-id', []);
    await tick();
  } finally {
    f.rejectWrite = false;
    f.rejectClose = false;
  }
});
