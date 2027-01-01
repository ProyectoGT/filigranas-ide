import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAppError, safeIpc } from '../src/app/ipcTyped.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function collectRustCommands(): Map<string, string[]> {
  const commands = new Map<string, string[]>();
  const rustRoot = join(ROOT, 'src-tauri', 'src');

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.rs')) {
        const src = readFileSync(full, 'utf8');
        const re = /#\[tauri::command[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub\s+)?(?:async\s+)?fn\s+([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*(?:->|\{)/g;
        for (const m of src.matchAll(re)) {
          const name = m[1];
          const paramsRaw = m[2];
          const params: string[] = [];
          for (const part of paramsRaw.split(',')) {
            const clean = part.trim().replace(/^mut\s+/, '');
            if (!clean) continue;
            const colon = clean.indexOf(':');
            if (colon <= 0) continue;
            const paramName = clean.slice(0, colon).trim();
            const paramType = clean.slice(colon + 1).trim();
            if (/\b(AppHandle|State|Window|WebviewWindow|Runtime)\b/.test(paramType)) continue;
            const camel = paramName.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
            params.push(camel);
          }
          commands.set(name, params);
        }
      }
    }
  };

  walk(rustRoot);
  return commands;
}

function extractIpcInvokeKeys(ipcSrc: string, cmd: string): string[] | null {
  const escaped = cmd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Soporta genéricos anidados como invoke<Record<string, unknown>>('cmd', { ... })
  const re = new RegExp(`invoke(?:<[^()]+>)?\\(\\s*'${escaped}'\\s*(?:,\\s*\\{([\\s\\S]*?)\\})?\\s*\\)`);
  const match = re.exec(ipcSrc);
  if (!match) return null;
  if (!match[1]) return [];
  const body = match[1];
  const keys: string[] = [];
  for (const part of body.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const colon = clean.indexOf(':');
    const key = (colon > 0 ? clean.slice(0, colon) : clean).trim();
    if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)) {
      keys.push(key);
    }
  }
  return keys;
}

test('contratos IPC extremo a extremo: claves reales pasadas por src/ipc.ts coinciden con firmas Rust #[tauri::command]', () => {
  const rustCmds = collectRustCommands();
  const ipcSrc = readFileSync(join(ROOT, 'src', 'ipc.ts'), 'utf8');

  const commandsToVerify = [
    'jev_decisions_list',
    'context_manifests_list',
    'set_app_icon',
    'update_install',
    'quota_wait_schedule',
    'brain_decide_inference',
    'session_send',
    'session_permission_mode',
    'services_list',
    'containers_list',
    'container_exec',
    'qa_reference_compare',
    'qa_reference_set',
  ];

  for (const cmd of commandsToVerify) {
    const rustParams = rustCmds.get(cmd);
    assert.ok(rustParams, `Comando Rust #[tauri::command] no encontrado: ${cmd}`);
    const tsKeys = extractIpcInvokeKeys(ipcSrc, cmd);
    assert.ok(tsKeys !== null, `Falta invoke('${cmd}', ...) en src/ipc.ts`);
    for (const key of tsKeys) {
      assert.ok(
        rustParams.includes(key),
        `Clave '${key}' enviada por src/ipc.ts en '${cmd}' no existe en la firma Rust (${rustParams.join(', ')})`,
      );
    }
  }
});

test('AppError tipado: normalizeAppError y safeIpc manejan formato Rust "CODE: msg", JSON, Error y texto plano', async () => {
  const rustDisplay = normalizeAppError('PERMISSION_DENIED: ruta fuera del workspace');
  assert.equal(rustDisplay.code, 'PERMISSION_DENIED');
  assert.equal(rustDisplay.message, 'ruta fuera del workspace');
  assert.equal(rustDisplay.retryable, false);

  const structured = normalizeAppError({ code: 'TIMEOUT', message: 'Tiempo agotado', detail: '5s' });
  assert.equal(structured.code, 'TIMEOUT');
  assert.equal(structured.retryable, true);
  assert.equal(structured.detail, '5s');

  const fromJson = normalizeAppError(JSON.stringify({ code: 'CONFLICT', message: 'Conflicto' }));
  assert.equal(fromJson.code, 'CONFLICT');

  const okRes = await safeIpc(async () => 42);
  assert.deepEqual(okRes, { ok: true, data: 42 });

  const errRes = await safeIpc(async () => {
    throw new Error('fallo de red');
  });
  assert.equal(errRes.ok, false);
  if (!errRes.ok) assert.equal(errRes.error.message, 'fallo de red');
});

test('sustitución completa del frontend legacy: especimen.js y src/puente eliminados, CSS sin !important', () => {
  assert.equal(existsSync(join(ROOT, 'public', 'contraluz', 'especimen.js')), false, 'especimen.js debe estar eliminado');
  assert.equal(existsSync(join(ROOT, 'src', 'puente')), false, 'src/puente debe estar eliminado');

  const indexHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(indexHtml, /especimen\.js/);

  for (const cssFile of ['src/app/control/control-tokens.css', 'src/app/control/control.css']) {
    const css = readFileSync(join(ROOT, cssFile), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /!important/, `${cssFile} no debe contener !important`);
  }
});
