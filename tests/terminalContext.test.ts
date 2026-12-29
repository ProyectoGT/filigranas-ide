// FE-02 / RF-16 / DEC-01: los terminales pertenecen a proyecto + sesión; navegar no
// los mata ni los mezcla. Además cubre aquí (sin DOM) la lógica cableada de
// addons: WebGL con caída por onContextLoss, Sixel/IIP con límites, Unicode 11,
// búsqueda y el envoltorio Kitty (consulta q=0/q=1/q=2, RGBA/RGB/PNG/chunked,
// borrado, bytes ajenos intactos y paquetes partidos entre lecturas del PTY).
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
  termWrites: [] as string[],
  onTermWrite: null as ((d: string) => void) | null,
  roDisconnects: 0,
  subDisposes: 0,
  termDisposes: 0,
  cssVars: {} as Record<string, string>,
  nextOpenPromise: null as Promise<number> | null,
  rejectWrite: false,
  rejectResize: false,
  rejectClose: false,
  webglCtors: 0,
  webglHandlers: [] as (() => void)[],
  webglDisposes: 0,
  imageOpts: [] as any[],
  imageDisposes: 0,
  searchCalls: [] as any[],
  unicodeCtors: 0,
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
  ['@xterm/addon-webgl', 'export class WebglAddon{constructor(){globalThis.fixture.webglCtors++;}onContextLoss(cb){globalThis.fixture.webglHandlers.push(cb);return{dispose(){}};}dispose(){globalThis.fixture.webglDisposes++;}}'],
  ['@xterm/addon-image', 'export class ImageAddon{constructor(o){globalThis.fixture.imageOpts.push(o);}dispose(){globalThis.fixture.imageDisposes++;}reset(){}}'],
  ['@xterm/addon-search', 'export class SearchAddon{findNext(t,o){globalThis.fixture.searchCalls.push([\'next\',t,o]);return true;}findPrevious(t,o){globalThis.fixture.searchCalls.push([\'prev\',t,o]);return true;}clearDecorations(){globalThis.fixture.searchCalls.push([\'clear\']);}}'],
  ['@xterm/addon-unicode11', 'export class Unicode11Addon{constructor(){globalThis.fixture.unicodeCtors++;}}'],
  ['@xterm/xterm', `export class Terminal{
    cols=80;rows=24;options;
    unicode={activeVersion:''};
    buffer={active:{cursorX:0,cursorY:0,type:'normal'}};
    constructor(opts){this.options={...(opts||{})};globalThis.fixture.terms.push(this);}
    loadAddon(){}open(){}write(d){globalThis.fixture.termWrites.push(d);if(globalThis.fixture.onTermWrite)globalThis.fixture.onTermWrite(String(d));if(String(d).includes('\\x1b[6n')){for(const cb of this._onDataCbs)cb('\\x1b[1;3R');}}
    _onDataCbs=[];
    writeln(line){globalThis.fixture.writelns.push(String(line));}
    onData(cb){this._onDataCbs.push(cb);globalThis.fixture.inputs.push(cb);return{dispose(){globalThis.fixture.subDisposes++;}};}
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

/* --- DEC-01 / RF-16: addons cableados en terminals.ts -------------------- */

const KQ = '\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\';
const OK31 = '\x1b_Gi=31;OK\x1b\\';

test('DEC-01: WebGL se activa y la pérdida de contexto devuelve renderer dom sin tocar el PTY', async () => {
  f.webglHandlers.length = 0;
  f.writes.length = 0;
  f.termWrites.length = 0;
  T.host('/p/GPU', '', 'g1');
  await tick();
  const st = T.state('/p/GPU', '', 'g1');
  assert.equal(st.renderer, 'webgl', 'con WebGL disponible el estado real debe ser webgl');
  assert.equal(st.webglContextLost, false);
  assert.equal(f.webglHandlers.length, 1, 'debe registrar onContextLoss');
  assert.ok(f.imageOpts.length >= 1, 'ImageAddon debe cargar');
  assert.equal(f.imageOpts[f.imageOpts.length - 1].sixelSupport, true);
  assert.equal(f.imageOpts[f.imageOpts.length - 1].iipSupport, true);
  assert.equal(f.imageOpts[f.imageOpts.length - 1].pixelLimit, 4_194_304);
  assert.equal(f.imageOpts[f.imageOpts.length - 1].storageLimit, 64);

  f.webglHandlers[f.webglHandlers.length - 1]();
  const st2 = T.state('/p/GPU', '', 'g1');
  assert.equal(st2.renderer, 'dom', 'la pérdida de contexto debe caer al renderer dom');
  assert.equal(st2.webglContextLost, true);
  assert.ok(f.webglDisposes >= 1, 'el addon WebGL debe soltarse al perder contexto');

  // La sesión sigue viva: los datos del PTY siguen llegando al terminal.
  const ch = f.channels[f.channels.length - 1];
  f.termWrites.length = 0;
  ch.onmessage({ kind: 'data', data: 'VIVO\r\n' });
  assert.equal(f.termWrites.join(''), 'VIVO\r\n', 'los bytes del PTY deben seguir escribiéndose tras la caída');

  // Unicode 11 y Sixel quedan registrados en el estado real.
  assert.equal(st2.unicode, '11', 'Unicode 11 debe quedar activo');
  assert.equal(f.terms[f.terms.length - 1].unicode.activeVersion, '11');
  assert.equal(st2.sixel, true, 'ImageAddon con sixel debe quedar registrado');
  T.retain('/p/GPU', '', []);
  await tick();
});

test('RF-16: SearchAddon expone findNext/findPrevious/clearDecorations seguros en __filTerm', async () => {
  f.searchCalls.length = 0;
  T.host('/p/SEARCH', '', 's1');
  await tick();
  const ctl = T.search('/p/SEARCH', '', 's1');
  assert.ok(ctl, 'debe exponer controles para un terminal vivo');
  assert.equal(ctl.findNext('needle', { caseSensitive: true }), true);
  assert.equal(ctl.findPrevious('needle'), true);
  ctl.clearDecorations();
  assert.deepEqual(f.searchCalls, [['next', 'needle', { caseSensitive: true }], ['prev', 'needle', undefined], ['clear']]);
  assert.equal(T.search('/p/SEARCH', '', 'inexistente'), null, 'un panel sin terminal no debe dar controles');
  // La API existente no se rompe:
  assert.equal(typeof T.host, 'function');
  assert.equal(typeof T.cwd, 'function');
  assert.equal(typeof T.retain, 'function');
  T.retain('/p/SEARCH', '', []);
  await tick();
});

test('Kitty: consulta estándar (q=0) responde i=31;OK por la entrada del PTY sin ensuciar el terminal', async () => {
  f.writes.length = 0;
  f.termWrites.length = 0;
  T.host('/p/KITTY', '', 'k1');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  ch.onmessage({ kind: 'data', data: KQ });
  assert.deepEqual(f.writes.map((w: any) => w.data), [OK31]);
  assert.equal(f.termWrites.length, 0, 'el APC de consulta no debe llegar al terminal');
  const st = T.state('/p/KITTY', '', 'k1');
  assert.equal(st.kitty.responses, 1);
  assert.equal(st.kitty.stored, 0, 'una consulta no almacena imágenes');
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: q=1 suprime OK, q=2 suprime OK y errores; q=1 deja pasar los errores', async () => {
  f.writes.length = 0;
  T.host('/p/KITTY', '', 'k2');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  const q1 = '\x1b_Gi=34,s=1,v=1,a=q,t=d,f=24,q=1;AAAA\x1b\\';
  const q2err = '\x1b_Gi=35,s=1,v=1,a=q,t=d,f=99,q=2;AAAA\x1b\\';
  const q1err = '\x1b_Gi=36,s=1,v=1,a=q,t=d,f=99,q=1;AAAA\x1b\\';
  ch.onmessage({ kind: 'data', data: q1 });
  ch.onmessage({ kind: 'data', data: q2err });
  assert.deepEqual(f.writes.map((w: any) => w.data), [], 'q=1 suprime OK y q=2 suprime errores');
  ch.onmessage({ kind: 'data', data: q1err });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=36;EINVAL:f\x1b\\'], 'q=1 sigue emitiendo errores');
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: imagen RGBA f=32 y RGB f=24 se almacenan, pintan y responden OK', async () => {
  f.writes.length = 0;
  T.host('/p/KITTY', '', 'k3');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  const rgba = Buffer.alloc(8 * 8 * 4);
  for (let i = 0; i < 8 * 8; i++) { rgba[i * 4] = 255; rgba[i * 4 + 2] = 255; rgba[i * 4 + 3] = 255; }
  const rgb = Buffer.alloc(8 * 8 * 3);
  for (let i = 0; i < 8 * 8; i++) { rgb[i * 3] = 255; rgb[i * 3 + 2] = 255; }
  ch.onmessage({ kind: 'data', data: `\x1b_Gf=32,s=8,v=8,i=33,a=T;${rgba.toString('base64')}\x1b\\` });
  ch.onmessage({ kind: 'data', data: `\x1b_Gf=24,s=8,v=8,i=34,a=T;${rgb.toString('base64')}\x1b\\` });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=33;OK\x1b\\', '\x1b_Gi=34;OK\x1b\\']);
  const st = T.state('/p/KITTY', '', 'k3');
  assert.equal(st.kitty.stored, 2, 'RGBA y RGB quedan almacenadas');
  assert.ok(st.kitty.painted >= 2, 'ambas se pintan en la celda del cursor');
  // Repintar una imagen almacenada por i también responde OK.
  f.writes.length = 0;
  ch.onmessage({ kind: 'data', data: '\x1b_Gi=33,a=p\x1b\\' });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=33;OK\x1b\\']);
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: PNG f=100 con IHDR válida responde OK; imagen desconocida en a=p responde EINVAL', async () => {
  f.writes.length = 0;
  T.host('/p/KITTY', '', 'k4');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  // PNG mínima sintética: firma + IHDR con ancho/alto 4 (el decodificado real es del arnés con DOM).
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d]), Buffer.from('IHDR'),
    Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 6, 0, 0, 0]),
    Buffer.from([0, 0, 0, 0]),
  ]);
  ch.onmessage({ kind: 'data', data: `\x1b_Ga=T,f=100,i=35;${png.toString('base64')}\x1b\\` });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=35;OK\x1b\\']);
  f.writes.length = 0;
  ch.onmessage({ kind: 'data', data: '\x1b_Gi=999,a=p\x1b\\' });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=999;EINVAL:unknown image\x1b\\']);
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: fragmentos m=1 entre lecturas del PTY acumulan hasta m=0 y sólo entonces responden', async () => {
  f.writes.length = 0;
  T.host('/p/KITTY', '', 'k5');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  const rgb = Buffer.alloc(4 * 4 * 3);
  for (let i = 0; i < 4 * 4; i++) { rgb[i * 3] = 255; rgb[i * 3 + 2] = 255; }
  const b64 = rgb.toString('base64');
  // 48 bytes → 64 caracteres base64 sin relleno: dos mitades de 32 decodificables por separado.
  const mitad = b64.length / 2;
  ch.onmessage({ kind: 'data', data: `\x1b_Gi=40,f=24,s=4,v=4,a=T,m=1;${b64.slice(0, mitad)}\x1b\\` });
  assert.deepEqual(f.writes, [], 'con m=1 no hay respuesta');
  assert.equal(T.state('/p/KITTY', '', 'k5').kitty.pending, true, 'la transmisión queda en vuelo');
  ch.onmessage({ kind: 'data', data: `\x1b_Gi=40,m=0;${b64.slice(mitad)}\x1b\\` });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=40;OK\x1b\\'], 'm=0 finaliza y responde');
  assert.equal(T.state('/p/KITTY', '', 'k5').kitty.stored, 1);
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: APC partido entre lecturas y ESC suelto al final se reconstituyen sin perder bytes ajenos', async () => {
  f.writes.length = 0;
  f.termWrites.length = 0;
  T.host('/p/KITTY', '', 'k6');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  // La envolvente se corta a mitad del bloque de control y termina en la siguiente lectura.
  ch.onmessage({ kind: 'data', data: 'abc\x1b_Gi=31,s=1,v=1,a=q,t=d,f=2' });
  assert.deepEqual(f.termWrites, ['abc'], 'el texto previo pasa; el APC parcial se retiene');
  ch.onmessage({ kind: 'data', data: '4;AAAA\x1b\\' });
  assert.deepEqual(f.writes.map((w: any) => w.data), [OK31], 'el APC completado entre lecturas responde OK');
  // ESC suelto al final del trozo: se reconstituye con la lectura siguiente.
  f.termWrites.length = 0;
  ch.onmessage({ kind: 'data', data: 'x\x1b' });
  ch.onmessage({ kind: 'data', data: '[31mY' });
  assert.deepEqual(f.termWrites, ['x', '\x1b[31mY'], 'la secuencia CSI partida se reexpide intacta');
  // Un APC ajeno al protocolo Kitty pasa byte a byte.
  f.termWrites.length = 0;
  ch.onmessage({ kind: 'data', data: '\x1b_Xfoo\x1b\\DEF' });
  assert.deepEqual(f.termWrites, ['\x1b_Xfoo\x1b\\DEF'], 'APC ajeno: ni se consume ni se altera');
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: borrado d=a vacía caché y capa sin respuesta; d=i borra sólo esa imagen', async () => {
  f.writes.length = 0;
  T.host('/p/KITTY', '', 'k7');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  const rgba = Buffer.alloc(4 * 4 * 4, 255);
  ch.onmessage({ kind: 'data', data: `\x1b_Gf=32,s=4,v=4,i=51,a=T;${rgba.toString('base64')}\x1b\\` });
  ch.onmessage({ kind: 'data', data: `\x1b_Gf=32,s=4,v=4,i=52,a=T;${rgba.toString('base64')}\x1b\\` });
  f.writes.length = 0;
  ch.onmessage({ kind: 'data', data: '\x1b_Ga=d,d=i,i=51\x1b\\' });
  assert.deepEqual(f.writes, [], 'el borrado no responde');
  let st = T.state('/p/KITTY', '', 'k7');
  assert.equal(st.kitty.stored, 1, 'd=i borra sólo la imagen pedida');
  ch.onmessage({ kind: 'data', data: '\x1b_Ga=d,d=a\x1b\\' });
  st = T.state('/p/KITTY', '', 'k7');
  assert.equal(st.kitty.stored, 0, 'd=a vacía la caché');
  assert.equal(st.kitty.painted, 0);
  // RIS también limpia las imágenes.
  ch.onmessage({ kind: 'data', data: `\x1b_Gf=32,s=4,v=4,i=53,a=T;${rgba.toString('base64')}\x1b\\` });
  assert.equal(T.state('/p/KITTY', '', 'k7').kitty.stored, 1);
  ch.onmessage({ kind: 'data', data: '\x1bc' });
  assert.equal(T.state('/p/KITTY', '', 'k7').kitty.stored, 0, 'RIS limpia las imágenes kitty');
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('Kitty: límites estrictos rechazan dimensiones y payload desmesurados sin almacenar', async () => {
  f.writes.length = 0;
  T.host('/p/KITTY', '', 'k8');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  ch.onmessage({ kind: 'data', data: '\x1b_Gi=60,s=99999,v=2,a=q,t=d,f=24;AAAA\x1b\\' });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=60;EINVAL:dimensions\x1b\\']);
  f.writes.length = 0;
  // payload RGB de 2 píxeles con f=24 (necesita 6 bytes): longitud incorrecta.
  ch.onmessage({ kind: 'data', data: `\x1b_Gi=61,s=2,v=1,a=T,f=24;${Buffer.alloc(4, 1).toString('base64')}\x1b\\` });
  assert.deepEqual(f.writes.map((w: any) => w.data), ['\x1b_Gi=61;EINVAL:payload\x1b\\']);
  assert.equal(T.state('/p/KITTY', '', 'k8').kitty.stored, 0, 'nada desmesurado queda almacenado');
  T.retain('/p/KITTY', '', []);
  await tick();
});

test('limpieza: dispose suelta WebGL, ImageAddon y el estado desaparece sin fugas de registro', async () => {
  const webglBefore = f.webglDisposes;
  const imageBefore = f.imageDisposes;
  T.host('/p/CLEAN', '', 'c1');
  await tick();
  assert.ok(T.state('/p/CLEAN', '', 'c1'), 'estado vivo antes de cerrar');
  T.retain('/p/CLEAN', '', []);
  await tick();
  assert.equal(T.state('/p/CLEAN', '', 'c1'), null, 'el estado desaparece al cerrar el panel');
  assert.equal(T.search('/p/CLEAN', '', 'c1'), null, 'los controles de búsqueda desaparecen');
  assert.ok(f.webglDisposes > webglBefore, 'WebGL se suelta al desechar');
  assert.ok(f.imageDisposes > imageBefore, 'ImageAddon se suelta al desechar');
});

test('carrera pty.open: los eventos del canal que llegan antes de resolver no pierden CPR ni Kitty y respetan exit temprano', async () => {
  let resolveOpen!: (id: number) => void;
  f.nextOpenPromise = new Promise<number>((r) => { resolveOpen = r; });
  f.writes.length = 0;
  f.termWrites.length = 0;
  f.channels.length = 0;
  f.closes.length = 0;
  f.writelns.length = 0;

  T.host('/p/EARLY', '', 'e1');
  await tick();
  const ch = f.channels[f.channels.length - 1];
  assert.ok(ch && typeof ch.onmessage === 'function');

  // El PTY emite una consulta CPR y una consulta Kitty mientras pty.open sigue pendiente.
  ch.onmessage({ kind: 'data', data: '👍\x1b[6n' });
  ch.onmessage({ kind: 'data', data: KQ });
  assert.deepEqual(f.writes, [], 'no debe escribir antes de tener ptyId');

  resolveOpen(501);
  await tick();
  assert.deepEqual(
    f.writes.filter((w: any) => w.id === 501).map((w: any) => w.data),
    ['\x1b[1;3R', OK31],
    'CPR y Kitty recibidos durante pty.open deben responderse al quedar listo el canal',
  );
  T.retain('/p/EARLY', '', []);
  await tick();

  // Exit temprano durante pty.open: ptyId no debe quedar activo tras resolver.
  let resolveExitOpen!: (id: number) => void;
  f.nextOpenPromise = new Promise<number>((r) => { resolveExitOpen = r; });
  f.writes.length = 0;
  f.closes.length = 0;
  T.host('/p/EARLY_EXIT', '', 'e2');
  await tick();
  const ch2 = f.channels[f.channels.length - 1];
  ch2.onmessage({ kind: 'exit', code: 7 });
  resolveExitOpen(502);
  await tick();
  const onData2 = f.inputs[f.inputs.length - 1];
  onData2('echo muerto');
  assert.deepEqual(f.writes, [], 'exit temprano debe bloquear escrituras aunque pty.open resuelva después');
  T.retain('/p/EARLY_EXIT', '', []);
  await tick();
  assert.deepEqual(f.closes, [], 'retain tras exit temprano no debe llamar pty.close');
});

test('cierre antes de abrir: descarta eventos encolados, cierra el PTY tardío y el vaciado conserva el orden ante reentrada', async () => {
  // 1) Cierre antes de que resuelva pty.open: los eventos acumulados se vacían y el PTY tardío se cierra.
  let resolveClosedOpen!: (id: number) => void;
  f.nextOpenPromise = new Promise<number>((r) => { resolveClosedOpen = r; });
  f.termWrites.length = 0;
  f.writes.length = 0;
  f.closes.length = 0;
  f.channels.length = 0;

  T.host('/p/CLOSE_BEFORE_OPEN', '', 'c1');
  await tick();
  const chClosed = f.channels[f.channels.length - 1];
  const initialHandler = chClosed.onmessage;
  assert.equal(typeof initialHandler, 'function');

  chClosed.onmessage({ kind: 'data', data: 'ANTES_DE_CERRAR' });
  T.retain('/p/CLOSE_BEFORE_OPEN', '', []);
  assert.notEqual(chClosed.onmessage, initialHandler, 'al cerrar debe desenganchar el handler del canal para no retener la cola');
  chClosed.onmessage({ kind: 'data', data: 'DESPUES_DE_CERRAR' });

  resolveClosedOpen(601);
  await tick();
  assert.deepEqual(f.closes, [601], 'el PTY que abre tras cerrar debe cerrarse y no quedar huérfano');
  assert.deepEqual(f.termWrites, [], 'ningún evento encolado ni posterior debe escribirse tras cerrar');
  assert.deepEqual(f.writes, [], 'no debe responder al PTY tras cerrar');

  // 2) Reentrada durante el vaciado: un evento que llega mientras se drena la cola conserva el orden.
  let resolveOrderOpen!: (id: number) => void;
  f.nextOpenPromise = new Promise<number>((r) => { resolveOrderOpen = r; });
  f.termWrites.length = 0;
  f.channels.length = 0;

  T.host('/p/DRAIN_ORDER', '', 'd1');
  await tick();
  const chOrder = f.channels[f.channels.length - 1];
  chOrder.onmessage({ kind: 'data', data: 'PRIMERO' });
  chOrder.onmessage({ kind: 'data', data: 'SEGUNDO' });

  let reentered = false;
  f.onTermWrite = (d: string) => {
    if (d === 'PRIMERO' && !reentered) {
      reentered = true;
      chOrder.onmessage({ kind: 'data', data: 'TERCERO' });
    }
  };
  try {
    resolveOrderOpen(602);
    await tick();
  } finally {
    f.onTermWrite = null;
  }

  assert.deepEqual(
    f.termWrites,
    ['PRIMERO', 'SEGUNDO', 'TERCERO'],
    'un evento que llegue durante el vaciado debe conservar el orden sin adelantarse ni duplicarse',
  );
  T.retain('/p/DRAIN_ORDER', '', []);
  await tick();
});
