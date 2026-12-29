import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { launch, probe } from '../src-tauri/src/browser/runtime.mjs';

const chrome = join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe');
export const mountBrowser = process.env.FILIGRANAS_MOUNT_CHROMIUM ||
  (process.platform === 'win32' && existsSync(chrome) ? chrome : undefined);

const profileErrors = new Set([
  'invalid_local_state', 'invalid_cookie_database', 'profile_browser_mismatch',
  'qa_test_profile_close_failed',
]);
const systemErrors = new Set([
  'EACCES', 'EBUSY', 'EEXIST', 'EIO', 'EMFILE', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'EPERM',
  'ERR_SQLITE_ERROR', 'QA_COOKIE_STORE_TIMEOUT', 'QA_COOKIE_STORE_FAILED',
]);
export function profileFailureReason(error) {
  if (systemErrors.has(error?.code)) return error.code;
  if (profileErrors.has(error?.message)) return error.message;
  if (error?.message?.startsWith('qa_browser_unavailable:')) return 'qa_browser_unavailable';
  if (error?.message?.startsWith('qa_timeout_uncertain:')) return 'qa_timeout_uncertain';
  if (error instanceof SyntaxError) return 'invalid_profile_json';
  return 'unexpected_error';
}

async function browserIdentity(candidate) {
  const path = await realpath(candidate);
  const { size, mtimeMs } = await stat(path);
  return { path, size, mtimeMs };
}

async function validateProfile(profile) {
  const localState = JSON.parse(await readFile(join(profile, 'Local State'), 'utf8'));
  if (!localState || typeof localState !== 'object' || Array.isArray(localState)) throw Error('invalid_local_state');
  const db = new DatabaseSync(join(profile, 'Default', 'Network', 'Cookies'), { readOnly: true });
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
        db.prepare('SELECT count(*) AS total FROM cookies').get()?.total !== 0) {
      throw Error('invalid_cookie_database');
    }
  } finally {
    db.close();
  }
}

export async function prepareTemplate(root, candidate) {
  const executable = probe([candidate]).browser;
  const identity = await browserIdentity(executable);
  const browser = await launch({ origins: [], headless: true }, {
    candidates: [executable], waitForCookieStore: true,
    testProfile: {
      create: () => mkdtemp(join(root, 'seed-')),
      capture: async profile => {
        await validateProfile(profile);
        await rename(profile, join(root, 'template'));
      },
    },
  });
  let version;
  try {
    version = (await browser.health()).product;
  } finally {
    await browser.close();
  }
  const staged = join(root, 'manifest.tmp');
  await writeFile(staged, JSON.stringify({ identity, version }), { flag: 'wx' });
  await rename(staged, join(root, 'manifest.json'));
}

export async function copyTemplate(root, candidate, copy = cp) {
  let profile;
  try {
    const { identity, version } = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
    if (typeof version !== 'string' || JSON.stringify(identity) !== JSON.stringify(await browserIdentity(candidate))) {
      throw Error('profile_browser_mismatch');
    }
    profile = await mkdtemp(join(root, 'mount-'));
    await copy(join(root, 'template'), profile, {
      recursive: true,
      filter: path => !/^(?:singleton.*|lock|lockfile|.*\.lock)$/i.test(basename(path)),
    });
    await validateProfile(profile);
    return profile;
  } catch (error) {
    if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
    console.warn(`[chromium] Falló la copia del perfil inicializado (${profileFailureReason(error)}); se usará un perfil nuevo`);
    // Keep fallback profiles under the suite root so the supervisor can remove them too.
    return mkdtemp(join(root, 'mount-')).catch(() => undefined);
  }
}
