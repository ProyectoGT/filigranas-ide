import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  DEFAULT_STUDIO_VIEWPORT,
  clearStudioDraftContent,
  describeStudioVersions,
  formatStudioArtifactMeta,
  formatStudioBrief,
  normalizeScreenUrl,
  readStudioDraft,
  rememberStudioArtifact,
  rememberedStudioArtifact,
  resetStudioDrafts,
  resolveStudioTarget,
  writeStudioDraft,
} from '../src/next3/data/studioIdentidad.ts';

test('studioIdentidad: borradores, región y viewport se aíslan por (proyecto, artifact) incluso con IDs repetidos', () => {
  resetStudioDrafts();

  writeStudioDraft('/repo/alfa', '1', {
    text: 'Ajustar CTA en Alfa',
    region: { x: 10, y: 20, w: 120, h: 60 },
    vp: '390×844',
  });
  writeStudioDraft('/repo/alfa', '2', {
    text: 'Revisar tabla en Alfa',
    vp: '960×700',
  });
  writeStudioDraft('/repo/beta', '1', {
    text: 'Cambiar precio en Beta',
    region: { x: 5, y: 8, w: 40, h: 30 },
  });

  // Mismo ID '1' en proyectos distintos no se mezclan.
  const a1 = readStudioDraft('/repo/alfa', '1');
  const a2 = readStudioDraft('/repo/alfa', '2');
  const b1 = readStudioDraft('/repo/beta', '1');

  assert.equal(a1.text, 'Ajustar CTA en Alfa');
  assert.deepEqual(a1.region, { x: 10, y: 20, w: 120, h: 60 });
  assert.equal(a1.vp, '390×844');

  assert.equal(a2.text, 'Revisar tabla en Alfa');
  assert.equal(a2.region, null);
  assert.equal(a2.vp, '960×700');

  assert.equal(b1.text, 'Cambiar precio en Beta');
  assert.deepEqual(b1.region, { x: 5, y: 8, w: 40, h: 30 });
  assert.equal(b1.vp, DEFAULT_STUDIO_VIEWPORT);

  // Limpiar contenido tras envío de A1 no afecta a A2 ni a B1, y conserva el viewport de A1.
  const afterClear = clearStudioDraftContent('/repo/alfa', '1');
  assert.equal(afterClear.text, '');
  assert.equal(afterClear.region, null);
  assert.equal(afterClear.vp, '390×844');
  assert.equal(readStudioDraft('/repo/alfa', '2').text, 'Revisar tabla en Alfa');
  assert.equal(readStudioDraft('/repo/beta', '1').text, 'Cambiar precio en Beta');

  // Artifact seleccionado recordado por proyecto.
  rememberStudioArtifact('/repo/alfa', '2');
  rememberStudioArtifact('/repo/beta', '1');
  assert.equal(rememberedStudioArtifact('/repo/alfa'), '2');
  assert.equal(rememberedStudioArtifact('/repo/beta'), '1');
});

test('resolveStudioTarget: exige sesión válida del mismo proyecto y contexto coherente', () => {
  const baseSessions = [
    { id: '101', projectId: '/repo/alfa' },
    { id: '102', projectId: '/repo/alfa' },
  ];
  const coreSessions = {
    '101': { project: '/repo/alfa' },
    '102': { project: '/repo/alfa' },
    '201': { project: '/repo/beta' },
  };

  // Destino válido del mismo proyecto.
  const ok = resolveStudioTarget({
    real: true,
    projectId: '/repo/alfa',
    projectName: 'Alfa',
    activeProject: '/repo/alfa',
    syncProject: '/repo/alfa',
    contextLoading: false,
    activeSessionId: '101',
    worldSessions: baseSessions,
    coreSessions,
  });
  assert.deepEqual(ok, { ok: true, state: 'ok', sessionId: '101' });

  // Destino ausente.
  const missing = resolveStudioTarget({
    real: true,
    projectId: '/repo/alfa',
    projectName: 'Alfa',
    activeProject: '/repo/alfa',
    syncProject: '/repo/alfa',
    contextLoading: false,
    activeSessionId: null,
    worldSessions: baseSessions,
    coreSessions,
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.state, 'missing');

  // Destino ajeno (sesión de Beta mientras Studio muestra Alfa).
  const foreign = resolveStudioTarget({
    real: true,
    projectId: '/repo/alfa',
    projectName: 'Alfa',
    activeProject: '/repo/alfa',
    syncProject: '/repo/alfa',
    contextLoading: false,
    activeSessionId: '201',
    worldSessions: baseSessions,
    coreSessions,
  });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.state, 'foreign');
  assert.match(foreign.reason, /otro proyecto/i);

  // Contexto incoherente durante cambio de proyecto o carga.
  const loading = resolveStudioTarget({
    real: true,
    projectId: '/repo/alfa',
    projectName: 'Alfa',
    activeProject: '/repo/alfa',
    syncProject: '/repo/alfa',
    contextLoading: true,
    activeSessionId: '101',
    worldSessions: baseSessions,
    coreSessions,
  });
  assert.equal(loading.ok, false);
  assert.equal(loading.state, 'incoherent');

  const mismatchedSync = resolveStudioTarget({
    real: true,
    projectId: '/repo/alfa',
    projectName: 'Alfa',
    activeProject: '/repo/alfa',
    syncProject: '/repo/beta',
    contextLoading: false,
    activeSessionId: '101',
    worldSessions: baseSessions,
    coreSessions,
  });
  assert.equal(mismatchedSync.ok, false);
  assert.equal(mismatchedSync.state, 'incoherent');
});

test('formatStudioBrief y normalizeScreenUrl: conservan referencia a proyecto/artifact y rechazan URL vacía o espacios', () => {
  assert.equal(normalizeScreenUrl(''), '');
  assert.equal(normalizeScreenUrl('   \t\n '), '');
  assert.equal(normalizeScreenUrl(null), '');
  assert.equal(normalizeScreenUrl('  http://127.0.0.1:4173/login  '), 'http://127.0.0.1:4173/login');

  assert.equal(
    formatStudioBrief({
      projectId: '/repo/alfa',
      projectName: 'Alfa',
      artifactName: 'Login Alfa',
      vp: '390×844',
      region: { x: 12, y: 24, w: 100, h: 48 },
      text: 'Subir contraste',
    }),
    '[Studio Alfa · 390×844 · Login Alfa · región 12,24 100×48]: Subir contraste',
  );
  assert.equal(
    formatStudioBrief({
      projectId: '/repo/beta',
      projectName: 'Beta',
      artifactName: 'Checkout Beta',
      vp: '1440×900',
      region: null,
      text: 'Alinear total',
    }),
    '[Studio Beta · 1440×900 · Checkout Beta]: Alinear total',
  );
});

test('formatStudioArtifactMeta: en modo real muestra solo la revisión actual o sin revisión; demo mantiene el recuento', () => {
  assert.equal(formatStudioArtifactMeta('Pantalla', ['r3'], true), 'Pantalla · r3');
  assert.equal(formatStudioArtifactMeta('Pantalla aprobada', ['r2'], true), 'Pantalla aprobada · r2');
  assert.equal(formatStudioArtifactMeta('Pantalla', [], true), 'Pantalla · sin revisión');
  assert.equal(formatStudioArtifactMeta('Componente', ['v1', 'v2', 'v3'], false), 'Componente · 3 versiones');
});

test('describeStudioVersions: en modo real nunca declara aprobada ni verificada una revisión por ser la última', () => {
  // Sin aprobación en pantalla (approved === null).
  const unapproved = describeStudioVersions(['r1', 'r2', 'r3'], { real: true, screenApproved: null });
  assert.equal(unapproved.length, 3);
  assert.equal(unapproved[0].label, 'r3');
  assert.equal(unapproved[0].current, true);
  assert.equal(unapproved[0].approval, 'unapproved');
  assert.equal(unapproved[0].dotClass, 'dot');
  assert.match(unapproved[0].text, /r3 · actual · sin aprobación/);
  for (const item of unapproved) {
    assert.notEqual(item.approval, 'approved');
    assert.ok(!item.dotClass.includes('approved'));
    assert.ok(!item.dotClass.includes('verified'));
  }

  // Con shot aprobado a nivel de pantalla (approved: 77), sin respaldo por revisión.
  const unknown = describeStudioVersions(['r1', 'r2'], { real: true, screenApproved: 77 });
  assert.equal(unknown[0].label, 'r2');
  assert.equal(unknown[0].approval, 'unknown');
  assert.equal(unknown[0].dotClass, 'dot');
  assert.match(unknown[0].text, /r2 · actual · hay una captura aprobada; no consta su revisión/);
  assert.equal(unknown[1].approval, 'unknown');
  assert.match(unknown[1].text, /r1 · hay una captura aprobada; no consta su revisión/);

  // Sin revisiones: devuelve lista vacía en cualquier combinación de modo y screenApproved.
  for (const real of [true, false]) {
    for (const screenApproved of [77, null, undefined] as const) {
      assert.deepEqual(describeStudioVersions([], { real, screenApproved }), []);
    }
  }

  // Modo de ejemplo (real: false): la última es «actual» (dot approved) y las anteriores sin sufijo (dot verified),
  // con independencia de screenApproved o de aprobación explícita en la entrada.
  for (const screenApproved of [77, null, undefined] as const) {
    const demo = describeStudioVersions(
      [{ label: 'v1', approved: false }, { label: 'v2', approved: true }, 'v3'],
      { real: false, screenApproved },
    );
    assert.deepEqual(
      demo.map(({ label, current, approval, dotClass, text }) => ({ label, current, approval, dotClass, text })),
      [
        { label: 'v3', current: true, approval: 'approved', dotClass: 'dot approved', text: 'v3 · actual' },
        { label: 'v2', current: false, approval: 'unknown', dotClass: 'dot verified', text: 'v2' },
        { label: 'v1', current: false, approval: 'unknown', dotClass: 'dot verified', text: 'v1' },
      ],
    );
  }

  // Modo real, sin dato explícito y screenApproved === undefined (metadato ausente):
  // nunca afirma que exista una captura aprobada.
  const missingMeta = describeStudioVersions(['r1', 'r2'], { real: true, screenApproved: undefined });
  assert.deepEqual(
    missingMeta.map(({ label, current, approval, dotClass, text }) => ({ label, current, approval, dotClass, text })),
    [
      { label: 'r2', current: true, approval: 'unknown', dotClass: 'dot', text: 'r2 · actual · aprobación desconocida' },
      { label: 'r1', current: false, approval: 'unknown', dotClass: 'dot', text: 'r1 · aprobación desconocida' },
    ],
  );
  for (const item of missingMeta) {
    assert.doesNotMatch(item.text, /captura aprobada/i);
  }

  // Modo real con respaldo explícito por revisión (true/false), tanto actual como anterior,
  // independientemente de screenApproved (ID, null o undefined).
  for (const screenApproved of [77, null, undefined] as const) {
    const backed = describeStudioVersions(
      [{ label: 'r1', approved: true }, { label: 'r2', approved: false }],
      { real: true, screenApproved },
    );
    assert.deepEqual(
      backed.map(({ label, current, approval, dotClass, text }) => ({ label, current, approval, dotClass, text })),
      [
        { label: 'r2', current: true, approval: 'unapproved', dotClass: 'dot', text: 'r2 · actual · sin aprobación' },
        { label: 'r1', current: false, approval: 'approved', dotClass: 'dot approved', text: 'r1 · aprobada' },
      ],
    );

    const backedCurrentApproved = describeStudioVersions(
      [{ label: 'r1', approved: false }, { label: 'r2', approved: true }],
      { real: true, screenApproved },
    );
    assert.deepEqual(
      backedCurrentApproved.map(({ label, current, approval, dotClass, text }) => ({ label, current, approval, dotClass, text })),
      [
        { label: 'r2', current: true, approval: 'approved', dotClass: 'dot approved', text: 'r2 · actual · aprobada' },
        { label: 'r1', current: false, approval: 'unapproved', dotClass: 'dot', text: 'r1 · sin aprobación' },
      ],
    );
  }
});

const CHROME_CANDIDATES = [
  process.env.FILIGRANAS_CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter((p): p is string => Boolean(p && existsSync(p)));

test('Studio (componente real en Chromium con IPC controlado y dos proyectos/artifacts)', (t) => {
  if (!CHROME_CANDIDATES.length || !existsSync('dist/index.html')) {
    t.skip('Requiere dist/ compilado y Chromium/Chrome local');
    return;
  }
  const r = spawnSync(
    process.execPath,
    ['tests/studioIdentidadBrowser.mjs'],
    { encoding: 'utf8', env: { ...process.env, FILIGRANAS_CHROME_BIN: CHROME_CANDIDATES[0] } },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
