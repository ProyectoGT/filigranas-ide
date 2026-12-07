import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('ADR-T03: 100% de paridad entre Rust generate_handler!, src/ipc.ts y src/mock.ts', () => {
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
  const handlerMatch = libRs.match(/generate_handler!\[([\s\S]*?)\]/);
  assert.ok(handlerMatch, 'No se encontró generate_handler! en src-tauri/src/lib.rs');
  const rustCmds = [...handlerMatch[1].matchAll(/(?:[a-z0-9_]+::)+([a-z0-9_]+)/g)].map((m) => m[1]);
  assert.ok(rustCmds.length >= 350, `Se esperaban ≥350 comandos Rust, encontrados ${rustCmds.length}`);

  const ipcTs = fs.readFileSync(path.join(ROOT, 'src/ipc.ts'), 'utf8');
  const ipcCmds = new Set([...ipcTs.matchAll(/invoke(?:<[\s\S]*?>)?\(\s*['"]([a-z0-9_]+)['"]/g)].map((m) => m[1]));

  const mockTs = fs.readFileSync(path.join(ROOT, 'src/mock.ts'), 'utf8');
  const mockCmds = new Set([...mockTs.matchAll(/case\s+['"]([a-z0-9_]+)['"]\s*:/g)].map((m) => m[1]));

  const missingInIpc = rustCmds.filter((c) => !ipcCmds.has(c));
  const extraInIpc = [...ipcCmds].filter((c) => !rustCmds.includes(c));
  const missingInMock = [...ipcCmds].filter((c) => !mockCmds.has(c));

  assert.deepEqual(missingInIpc, [], `Comandos Rust sin wrapper en src/ipc.ts: ${missingInIpc.join(', ')}`);
  assert.deepEqual(extraInIpc, [], `Wrappers en src/ipc.ts sin comando Rust: ${extraInIpc.join(', ')}`);
  assert.deepEqual(missingInMock, [], `Comandos en src/ipc.ts sin simulador en src/mock.ts: ${missingInMock.join(', ')}`);
});
