import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agruparPintado, type Temporizador } from '../src/streamPaint.ts';

function relojFalso() {
  let ahora = 0;
  let cola: { f: () => void; en: number; id: number }[] = [];
  let n = 0;
  const t: Temporizador = {
    poner: (f, ms) => { const id = ++n; cola.push({ f, en: ahora + ms, id }); return id; },
    quitar: (id) => { cola = cola.filter((x) => x.id !== id); },
    ahora: () => ahora,
  };
  const avanzar = (ms: number) => {
    const fin = ahora + ms;
    for (;;) {
      cola.sort((a, b) => a.en - b.en);
      const x = cola[0];
      if (!x || x.en > fin) break;
      cola.shift(); ahora = x.en; x.f();
    }
    ahora = fin;
  };
  return { t, avanzar, programados: () => cola.length };
}

test('una ráfaga de varias sesiones se vuelca y pinta una vez por ventana', () => {
  const r = relojFalso();
  const volcados: string[][] = [];
  let pintados = 0;
  const a = agruparPintado(120, (ids) => { volcados.push(ids.sort()); return true; }, () => { pintados++; }, r.t);
  // 300 eventos/s durante 1 s repartidos en 6 sesiones.
  for (let ms = 0; ms < 1000; ms += 20) {
    for (const sid of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']) a.marcar(sid);
    r.avanzar(20);
  }
  r.avanzar(200);
  assert.ok(pintados <= 10, `pintó ${pintados} veces`);
  assert.ok(pintados >= 8, `pintó solo ${pintados} veces`);
  assert.deepEqual(volcados[0], ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  assert.equal(a.pendientes(), 0);
});

test('el primer cambio tras un rato en calma se vuelca sin esperar', () => {
  const r = relojFalso();
  let pintados = 0;
  const a = agruparPintado(120, () => true, () => { pintados++; }, r.t);
  a.marcar('c1');
  r.avanzar(0);
  assert.equal(pintados, 1);
  r.avanzar(500);
  a.marcar('c1');
  r.avanzar(0);
  assert.equal(pintados, 2);
});

test('sin cambios visibles no repinta, y vaciar vuelca al momento', () => {
  const r = relojFalso();
  let pintados = 0;
  const vistos: string[] = [];
  const a = agruparPintado(120, (ids) => { vistos.push(...ids); return ids.includes('visible'); }, () => { pintados++; }, r.t);
  a.marcar('fondo');
  r.avanzar(0);
  assert.equal(pintados, 0);
  a.marcar('visible');
  a.vaciar();
  assert.equal(pintados, 1);
  assert.equal(r.programados(), 0);
  assert.deepEqual(vistos, ['fondo', 'visible']);
});

test('un cambio marcado mientras se aplica el volcado no se pierde ni duplica', () => {
  const r = relojFalso();
  const volcados: string[][] = [];
  let a!: ReturnType<typeof agruparPintado>;
  a = agruparPintado(120, (ids) => {
    volcados.push(ids);
    if (volcados.length === 1) a.marcar('c2'); // llega otro evento en mitad del volcado
    return true;
  }, () => {}, r.t);
  a.marcar('c1');
  r.avanzar(0);
  assert.deepEqual(volcados, [['c1']]);
  assert.equal(a.pendientes(), 1);
  r.avanzar(119);
  assert.equal(volcados.length, 1, 'respeta la ventana');
  r.avanzar(1);
  assert.deepEqual(volcados, [['c1'], ['c2']]);
  assert.equal(r.programados(), 0);
});

test('vaciar sin pendientes no pinta y un fallo al aplicar no bloquea los siguientes volcados', () => {
  const r = relojFalso();
  let pintados = 0;
  let fallar = true;
  const a = agruparPintado(50, () => { if (fallar) throw new Error('boom'); return true; }, () => { pintados++; }, r.t);
  a.vaciar();
  assert.equal(pintados, 0);
  a.marcar('c1');
  assert.throws(() => a.vaciar(), /boom/);
  fallar = false;
  a.marcar('c1');
  r.avanzar(50);
  assert.equal(pintados, 1, 'el agrupador sigue vivo tras el error');
  assert.equal(r.programados(), 0);
});
