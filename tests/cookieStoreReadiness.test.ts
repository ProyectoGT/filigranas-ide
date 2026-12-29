import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COOKIE_STORE_TIMEOUT_MS, ensureCookieStore, launch, probe } from '../src-tauri/src/browser/runtime.mjs';

const hasBrowser = (() => {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
})();

test('el plazo de cookies supera los 20 s y deja margen en los montajes de 30 s', () => {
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

test('la espera de cookies falla con qa_cookie_store_timeout si la tubería no responde', async () => {
  await assert.rejects(
    ensureCookieStore(() => new Promise(() => {}), { timeoutMs: 40 }),
    (error: any) => {
      assert.equal(error.code, 'QA_COOKIE_STORE_TIMEOUT');
      assert.match(error.message, /^qa_cookie_store_timeout: \d+ms$/);
      assert.ok(error.cookieStoreMs >= 30 && error.cookieStoreMs < 1000, `ms=${error.cookieStoreMs}`);
      assert.equal(error.message, `qa_cookie_store_timeout: ${error.cookieStoreMs}ms`);
      return true;
    },
  );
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
