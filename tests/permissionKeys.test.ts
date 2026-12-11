import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION_KEYS, closedBranchNotice, permissionKeysHelp } from '../src/permissionKeys.ts';

test('F34: la ayuda de Ajustes muestra los mismos atajos que usa el chat', () => {
  assert.equal(PERMISSION_KEYS.allow.code, 'KeyY');
  assert.equal(PERMISSION_KEYS.decline.code, 'KeyN');
  const help = permissionKeysHelp();
  assert.ok(help.includes(PERMISSION_KEYS.allow.label) && help.includes(PERMISSION_KEYS.decline.label), help);
  assert.ok(!/⌘↩|⌘⌫/.test(help), 'no anuncia atajos que no existen');
  assert.equal(permissionKeysHelp((k) => k.replace('⌘', 'Ctrl+')), 'Permitir Ctrl+Y · Ahora no Ctrl+N');
});

test('F34: el aviso de rama conservada apunta a un destino de la navegación actual', () => {
  const notice = closedBranchNotice('feature/x', 'Ana');
  assert.ok(!notice.includes('Trabajo'), notice);
  assert.match(notice, /Ramas sin integrar/);
  assert.match(notice, /Larry/);
});
