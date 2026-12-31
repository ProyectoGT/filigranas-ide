import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// El contrato del registro del proyecto refleja los tipos de Rust campo a campo.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const rust = readFileSync(`${ROOT}src-tauri/src/registro_proyecto.rs`, 'utf8');
const ipc = readFileSync(`${ROOT}src/ipc.ts`, 'utf8');
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

test('registro: los tipos y argumentos de src/ipc.ts coinciden con Rust', () => {
  for (const [enRust, enTs] of [['Enlace', 'RegistroIssue'], ['Entrada', 'RegistroEntrada'], ['Ajustes', 'RegistroAjustes'], ['RevisionIssue', 'RegistroRevision']]) {
    const r = rust.match(new RegExp(`pub struct ${enRust} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
    const t = ipc.match(new RegExp(`export type ${enTs} = \\{([\\s\\S]*?)\\};`))?.[1] ?? '';
    const campos = [...r.matchAll(/pub ([a-z_]+):/g)].map((m) => camel(m[1])).sort();
    assert.ok(campos.length, `falta ${enRust}`);
    assert.deepEqual([...t.matchAll(/(?:^|[;\n])\s*([a-zA-Z]+):/g)].map((m) => m[1]).sort(), campos, enTs);
  }
  const comandos = [...rust.matchAll(/#\[tauri::command\]\npub (?:async )?fn (\w+)\(([^)]*)\)/g)];
  assert.equal(comandos.length, 10);
  for (const [, nombre, args] of comandos) {
    const esperados = args.split(',').map((x) => x.trim().split(':')[0]).filter((x) => x && x !== 'app').map(camel).sort();
    const enviados = ipc.match(new RegExp(`'${nombre}', \\{([^}]*)\\}`))?.[1] ?? '';
    assert.deepEqual(enviados.split(',').map((x) => x.trim()).filter(Boolean).sort(), esperados, nombre);
  }
});

test('registro: los estados de una issue son los mismos en SQLite y en la interfaz', () => {
  const sql = rust.match(/CHECK\(estado IN \(([^)]*)\)\)/)?.[1] ?? '';
  const ts = ipc.match(/export type RegistroIssue = \{\n\s*estado: ([^;]*);/)?.[1] ?? '';
  const nombres = (s: string) => [...s.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.equal(nombres(sql).length, 6);
  assert.deepEqual(nombres(ts), nombres(sql));
});
