import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createWaitUntil, waitUntil } from './waitUntil.ts';

test('waitUntil pasa con un tick retrasado si la condición ya se cumple al agotar el plazo', async () => {
  let clock = 0;
  let ready = false;
  let checks = 0;

  await waitUntil(
    () => {
      checks++;
      return ready;
    },
    'estado listo tras tick largo',
    {
      timeoutMs: 100,
      intervalMs: 20,
      now: () => clock,
      sleep: async () => {
        // Simula una pausa del planificador que excede timeoutMs en un solo tick
        // mientras la condición se cumple durante esa pausa.
        clock += 250;
        ready = true;
      },
    },
  );

  assert.equal(checks, 2, 'debe realizar la comprobación inicial y la comprobación final');
});

test('waitUntil falla si la condición nunca se cumple e incluye mensaje, tiempo, comprobaciones y maxTick', async () => {
  let clock = 0;
  const ticks = [20, 75, 15];
  let idx = 0;

  await assert.rejects(
    () => waitUntil(
      () => false,
      'panel montado',
      {
        timeoutMs: 100,
        intervalMs: 20,
        now: () => clock,
        sleep: async () => {
          clock += ticks[idx++] ?? 20;
        },
        diag: () => 'estado=cargando',
      },
    ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /Timeout: panel montado/);
      assert.match(err.message, /elapsed=110ms/);
      assert.match(err.message, /polls=4/);
      assert.match(err.message, /maxTick=75ms/);
      assert.match(err.message, /estado=cargando/);
      return true;
    },
  );
});

test('waitUntil no oculta el error de espera si el diagnóstico lanza', async () => {
  let clock = 0;

  await assert.rejects(
    () => waitUntil(
      () => false,
      'botón visible',
      {
        timeoutMs: 50,
        intervalMs: 20,
        now: () => clock,
        sleep: async () => { clock += 60; },
        diag: () => { throw new Error('DOM desmontado'); },
      },
    ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /Timeout: botón visible/);
      assert.match(err.message, /elapsed=60ms/);
      assert.match(err.message, /polls=2/);
      assert.match(err.message, /maxTick=60ms/);
      assert.match(err.message, /diag error: DOM desmontado/);
      return true;
    },
  );
});

test('waitUntil soporta condiciones asíncronas e ignoreErrors opcional', async () => {
  let clock = 0;
  let step = 0;
  const until = createWaitUntil({ timeoutMs: 200, intervalMs: 25, ignoreErrors: true });

  await until(
    async () => {
      step++;
      if (step === 1) throw new Error('iframe aún sin documento');
      return step >= 3;
    },
    'condición asíncrona con error transitorio',
  );

  assert.equal(step, 3);

  // Sin ignoreErrors, una excepción en la condición se propaga de inmediato.
  await assert.rejects(
    () => waitUntil(
      () => { throw new Error('fallo real'); },
      'no debe tragarse',
      { timeoutMs: 100, now: () => clock, sleep: async () => { clock += 20; } },
    ),
    /fallo real/,
  );
});
