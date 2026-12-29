import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COOKIE_STORE_TIMEOUT_MS, callWithDeadline, ensureCookieStore, launch, probe } from '../src-tauri/src/browser/runtime.mjs';

const hasBrowser = (() => {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
})();

test('el plazo de cookies supera los 20 s y deja margen en los montajes de 45 s', () => {
  assert.equal(COOKIE_STORE_TIMEOUT_MS, 25_000);
});

test('la espera de cookies acepta una tubería que responde tarde pero dentro del límite', async () => {
  const calls: unknown[][] = [];
  const started = Date.now();
  const ms = await ensureCookieStore(async (...args: unknown[]) => {
    calls.push(args);
    await new Promise(resolve => setTimeout(resolve, 35));
    return { cookies: [] };
  }, { timeoutMs: 300 });
  assert.deepEqual(calls, [['Storage.getCookies', {}, undefined, 300]]);
  assert.ok(ms >= 25, `ms=${ms}`);
  assert.ok(Date.now() - started < 300);
});

test('callWithDeadline vence de verdad si la tubería no responde y limpia pending', async () => {
  const written: string[] = [];
  const pipe = {
    id: 0,
    pending: new Map(),
    child: {
      stdio: [null, null, null, { write: (chunk: string) => { written.push(chunk); return true; } }],
    },
  };
  const started = Date.now();
  await assert.rejects(
    callWithDeadline(pipe, 40, 'Storage.getCookies', {}),
    (error: any) => {
      assert.equal(error.code, 'QA_DEADLINE_EXCEEDED');
      assert.match(error.message, /^qa_deadline_exceeded: Storage\.getCookies timeoutMs=40$/);
      return true;
    },
  );
  assert.ok(Date.now() - started >= 30);
  assert.equal(pipe.pending.size, 0);
  assert.equal(written.length, 1);
  assert.ok(written[0].endsWith('\0'));
  assert.deepEqual(JSON.parse(written[0].slice(0, -1)), { id: 1, method: 'Storage.getCookies', params: {} });
});

test('la espera de cookies falla con qa_cookie_store_timeout si callWithDeadline vence', async () => {
  const pipe = {
    id: 0,
    pending: new Map(),
    child: {
      stdio: [null, null, null, { write: () => true }],
    },
  };
  await assert.rejects(
    ensureCookieStore(
      (method: string, params: object, sessionId: string | undefined, timeoutMs: number) =>
        callWithDeadline(pipe, timeoutMs, method, params, sessionId),
      { timeoutMs: 40 },
    ),
    (error: any) => {
      assert.equal(error.code, 'QA_COOKIE_STORE_TIMEOUT');
      assert.match(error.message, /^qa_cookie_store_timeout: \d+ms$/);
      assert.ok(error.cookieStoreMs >= 30 && error.cookieStoreMs < 1000, `ms=${error.cookieStoreMs}`);
      assert.equal(error.message, `qa_cookie_store_timeout: ${error.cookieStoreMs}ms`);
      return true;
    },
  );
  assert.equal(pipe.pending.size, 0);
});

test('la espera de cookies falla con qa_cookie_store_failed si la tubería responde con error', async () => {
  await assert.rejects(
    ensureCookieStore(async () => { throw new Error('Cookies not available'); }, { timeoutMs: 300 }),
    (error: any) => {
      assert.equal(error.code, 'QA_COOKIE_STORE_FAILED');
      assert.match(error.message, /^qa_cookie_store_failed: \d+ms \(Cookies not available\)$/);
      assert.ok(error.cookieStoreMs >= 0 && error.cookieStoreMs < 300);
      return true;
    },
  );
});

test('con la opción desactivada no se llama a Storage.getCookies', async () => {
  let calls = 0;
  const ms = await ensureCookieStore(async () => {
    calls++;
    return {};
  }, { enabled: false, timeoutMs: 40 });
  assert.equal(ms, null);
  assert.equal(calls, 0);
});

test('launch deja desactivada la espera de cookies por defecto (garantía de producción)', { skip: !hasBrowser, timeout: 30_000 }, async () => {
  const browser = await launch({ origins: [], headless: true });
  try {
    assert.equal(browser.cookieStoreMs, null);
  } finally {
    await browser.close();
  }

  // Con cookieStoreTimeoutMs=0 pero sin activar waitForCookieStore, tampoco debe esperar ni fallar.
  const browserZero = await launch({ origins: [], headless: true }, { cookieStoreTimeoutMs: 0 });
  try {
    assert.equal(browserZero.cookieStoreMs, null);
  } finally {
    await browserZero.close();
  }
});

test('si la espera de cookies expira, launch cierra el perfil temporal antes de fallar', { skip: !hasBrowser, timeout: 30_000 }, async () => {
  const parent = await mkdtemp(join(tmpdir(), 'filigranas-cookie-store-'));
  const profileDir = join(parent, 'profile');
  let browser: any;
  try {
    let error: any;
    try {
      browser = await launch({ origins: [], headless: true, profileDir }, { waitForCookieStore: true, cookieStoreTimeoutMs: 0 });
    } catch (caught) {
      error = caught;
    }
    if (browser) await browser.close().catch(() => {});
    assert.ok(error, 'launch debía rechazar con timeout de cookies');
    assert.equal(error.code, 'QA_COOKIE_STORE_TIMEOUT');
    assert.match(error.message, /^qa_cookie_store_timeout: \d+ms$/);
    assert.equal(existsSync(profileDir), false);
  } finally {
    await rm(parent, { recursive: true, force: true }).catch(() => {});
  }
});
