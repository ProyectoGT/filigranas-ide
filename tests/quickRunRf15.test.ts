// RF-15: puerto efectivo, texto veraz del puerto, error al chat y destino de la sesión. Sin Chromium.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorParaChat, puertoEfectivo, sesionDestino, textoPuerto } from '../src/next3/ui/quickRunCiclo.ts';

const svc = (extra: Record<string, unknown> = {}) =>
  ({ id: 'web', name: 'web', command: 'pnpm dev', port: null, state: 'running', pid: 1, exitCode: null, logs: null, run: 'r', ...extra }) as any;

test('puerto: el configurado manda sobre el detectado; sin ninguno no hay preview', () => {
  assert.equal(puertoEfectivo(svc({ port: 3000, detectedPort: 5173 })), 3000);
  assert.equal(puertoEfectivo(svc({ detectedPort: 5173 })), 5173);
  assert.equal(puertoEfectivo(svc()), null);
});

test('puerto: solo afirma lo comprobado', () => {
  assert.equal(textoPuerto(svc({ detectedPort: 5173, portOpen: true })), 'Puerto 5173 detectado en la salida · responde');
  assert.equal(textoPuerto(svc({ port: 3000, portOpen: false })), 'Puerto 3000 configurado · no responde todavía');
  assert.equal(textoPuerto(svc({ port: 3000 })), 'Puerto 3000 configurado · no comprobado');
  assert.equal(textoPuerto(svc({ port: 3000, state: 'stopped', portOpen: true })), 'Puerto 3000 configurado · no comprobado');
  assert.equal(textoPuerto(svc()), '');
});

test('error al chat: cola del registro sin ANSI, acotada y sin romper el bloque de código', () => {
  const logs = Array.from({ length: 60 }, (_, i) => `\x1b[31mlinea ${i}\x1b[0m`).join('\n') + '\n```inyectado';
  const t = errorParaChat(svc({ state: 'failed', exitCode: 1 }), logs);
  assert.match(t, /^El servicio «web» \(`pnpm dev`\) falló \(código 1\)\./);
  assert.ok(!t.includes('\x1b'));
  assert.ok(!t.includes('linea 20\n'), 'solo las últimas 40 líneas');
  assert.ok(t.includes('linea 59'));
  assert.equal(t.match(/```/g)?.length, 2, 'un único bloque de código');
  assert.match(errorParaChat(svc({ state: 'exited', exitCode: 2 }), null), /No dejó salida/);
});

test('error al chat: solo a la sesión activa del mismo proyecto', () => {
  assert.equal(sesionDestino('s1', '/p/a', '/p/a'), 's1');
  assert.equal(sesionDestino('s1', '/p/b', '/p/a'), null);
  assert.equal(sesionDestino(null, undefined, '/p/a'), null);
  assert.equal(sesionDestino('s1', '/p/a', null), null);
});
