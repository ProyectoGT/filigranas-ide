import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// LAR-07 (Refs #172 #175 #170): el contrato IPC de crear/actualizar issues
// refleja los DTO de Rust campo a campo, sin campos inventados ni perdidos.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const rust = readFileSync(`${ROOT}src-tauri/src/delivery/github_issue_mutations.rs`, 'utf8');
const ipc = readFileSync(`${ROOT}src/ipc.ts`, 'utf8');
const mock = readFileSync(`${ROOT}src/mock.ts`, 'utf8');

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function rustFields(name: string): string[] {
  const m = rust.match(new RegExp(`pub struct ${name} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(m, `falta ${name} en Rust`);
  return [...m[1].matchAll(/pub ([a-z_]+):/g)].map((f) => camel(f[1])).sort();
}

function tsFields(name: string): string[] {
  const m = ipc.match(new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\};`));
  assert.ok(m, `falta ${name} en src/ipc.ts`);
  return m[1].split(/[;\n]/).map((p) => p.trim().match(/^([a-zA-Z]+)\??:/)?.[1]).filter((f): f is string => !!f).sort();
}

test('LAR-07: entradas y resultado de mutaciones de issues en paridad Rust ↔ TS', () => {
  for (const name of ['IssueCreateInput', 'IssueUpdateInput', 'IssueMutationResult']) {
    assert.deepEqual(tsFields(name), rustFields(name), name);
  }
});

test('LAR-07: wrappers con aprobación (revisión + prueba) y simuladores confirmados', () => {
  for (const cmd of ['issues_review_create', 'issues_create', 'issues_review_update', 'issues_update']) {
    assert.match(ipc, new RegExp(`invoke<[A-Za-z]+>\\('${cmd}'`), cmd);
    assert.match(mock, new RegExp(`case '${cmd}':`), cmd);
  }
  assert.match(ipc, /invoke<IssueMutationResult>\('issues_create', \{ project, input, proof \}\)/);
  assert.match(ipc, /invoke<IssueMutationResult>\('issues_update', \{ project, input, proof \}\)/);
  for (const outcome of ['created', 'already_existed', 'reconciled', 'updated', 'uncertain']) {
    assert.ok(rust.includes(`"${outcome}"`), `Rust no produce ${outcome}`);
    assert.ok(ipc.includes(`'${outcome}'`), `TS no declara ${outcome}`);
  }
  // Los DTO de lectura existentes no cambian.
  assert.match(ipc, /detail: \(project: string, number: number\) => invoke<RepoIssue>\('issues_detail', \{ project, number \}\)/);
});
