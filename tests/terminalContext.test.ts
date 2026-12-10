// FE-02: los terminales pertenecen a proyecto + sesión; navegar no los mata ni los mezcla.
import { registerHooks } from 'node:module';
import { relative, sep } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url));
const f: any = (globalThis as any).fixture = { appState: { sessions: {} as any }, opens: [] as any[], writes: [] as any[], closes: [] as number[], inputs: [] as ((d: string) => void)[] };
const g: any = globalThis;
g.window = globalThis;
g.document = { createElement: () => ({ className: '', clientWidth: 100, clientHeight: 100 }), documentElement: {} };
g.getComputedStyle = () => ({ getPropertyValue: () => '' });
g.ResizeObserver = class { observe() {} disconnect() {} };
g.requestAnimationFrame = () => 0;
const stub = new Map<string, string>([
  ['src/app/store.ts', 'export const appState=globalThis.fixture.appState;'],
  ['src/ipc.ts', 'const f=globalThis.fixture;export const pty={open:async(p,s)=>{f.opens.push({project:p,session:s});return f.opens.length;},close:async(id)=>{f.closes.push(id)},resize:async()=>{},write:async(id,data)=>f.writes.push({id,data})};'],
  ['@tauri-apps/api/core', 'export class Channel{}'],
  ['@xterm/addon-fit', 'export class FitAddon{fit(){}}'],
  ['@xterm/xterm', 'export class Terminal{cols=80;rows=24;loadAddon(){}open(){}write(){}writeln(){}onData(cb){globalThis.fixture.inputs.push(cb);return{dispose(){}};}dispose(){}}'],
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
