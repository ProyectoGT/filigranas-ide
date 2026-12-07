import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAppError, safeIpc } from '../src/app/ipcTyped.ts';

const ROOT = new URL('..', import.meta.url).pathname;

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
            // Ignorar inyecciones de Tauri (AppHandle, State, Window, WebviewWindow)
            if (/\b(AppHandle|State|Window|WebviewWindow|Runtime)\b/.test(paramType)) continue;
            // Convertir snake_case de Rust a camelCase (Tauri 2 rename_all = "camelCase")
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

test('contratos IPC extremo a extremo: nombres y argumentos de comandos críticos coinciden entre Rust y src/ipc.ts', () => {
  const rustCmds = collectRustCommands();
  const ipcSrc = readFileSync(join(ROOT, 'src', 'ipc.ts'), 'utf8');

  // Verificar comandos clave incluyendo los nuevos contratos H2/H3 y los corregidos en Fase 1
  const criticalCalls = [
    { cmd: 'jev_decisions_list', expectedKeys: ['project', 'limit'] },
    { cmd: 'context_manifests_list', expectedKeys: ['project', 'limit'] },
    { cmd: 'set_app_icon', expectedKeys: ['dark'] },
    { cmd: 'update_install', expectedKeys: ['confirmed'] },
    { cmd: 'quota_wait_schedule', expectedKeys: ['project', 'scope', 'provider', 'reason', 'attempt', 'maxAttempts'] },
    { cmd: 'brain_decide_inference', expectedKeys: ['project', 'id', 'approve', 'share'] },
    { cmd: 'session_send', expectedKeys: ['id', 'text', 'effort', 'task', 'attachments', 'expectedEngine', 'blocks'] },
  ];

  for (const check of criticalCalls) {
    const rustParams = rustCmds.get(check.cmd);
    assert.ok(rustParams, `Comando Rust #[tauri::command] no encontrado: ${check.cmd}`);
    for (const key of check.expectedKeys) {
      assert.ok(
        rustParams.includes(key),
        `Parámetro '${key}' en ${check.cmd} no existe en la firma Rust (${rustParams.join(', ')})`,
      );
    }
    assert.match(ipcSrc, new RegExp(`invoke(?:<[^>]+>)?\\('${check.cmd}'`), `Falta invoke('${check.cmd}') en src/ipc.ts`);
  }
});

test('AppError tipado: normalizeAppError y safeIpc manejan JSON estructurado, Error y texto plano', async () => {
  const structured = normalizeAppError({ code: 'TIMEOUT', message: 'Tiempo agotado', detail: '5s' });
  assert.equal(structured.code, 'TIMEOUT');
  assert.equal(structured.retryable, true);
  assert.equal(structured.detail, '5s');

  const fromJson = normalizeAppError(JSON.stringify({ code: 'PERMISSION_DENIED', message: 'Denegado' }));
  assert.equal(fromJson.code, 'PERMISSION_DENIED');
  assert.equal(fromJson.retryable, false);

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

  for (const cssFile of ['tokens.css', 'app.css']) {
    const css = readFileSync(join(ROOT, 'src', 'styles', cssFile), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /!important/, `${cssFile} no debe contener !important`);
  }
});
