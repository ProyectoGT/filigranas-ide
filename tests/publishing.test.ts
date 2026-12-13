import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { publishRelease, digest } from '../scripts/release/publish.mjs';
import { checkChannel } from '../scripts/release/channel-guard.mjs';
import { verifyPackage, targets } from '../scripts/release/verify-artifacts.mjs';
import { validateArtifactRun } from '../scripts/release/download-artifacts.mjs';

const info = { sha: 'a'.repeat(40), channel: 'development', version: '0.2.71-dev.0' };
function fixture(channel = 'development') {
  const provenance = { ...info, channel, version: channel === 'stable' ? '0.2.72' : info.version };
  const state: any = { releases: [], refs: {}, bytes: new Map(), uploads: 0, publications: 0, pointers: 0, failure: '', failUpload: 0, next: 1, blocked: false };
  const files = ['installer', 'latest.json', 'release-info.json', 'SHASUMS256.txt'].map(name => ({ name, bytes: Buffer.from(name === 'release-info.json' ? JSON.stringify(provenance) : name === 'latest.json' ? JSON.stringify({ version: provenance.version }) : name), path: name }));
  const byId = (id: number) => state.releases.find((r: any) => r.id === id);
  const attach = (r: any, file: any) => {
    const a = { id: state.next++, name: file.name, size: file.bytes.length, digest: digest(file.bytes), state: 'uploaded' };
    r.assets.push(a); state.bytes.set(a.id, file.bytes); return a;
  };
  const remote: any = {
    releases: () => structuredClone(state.releases),
    guard: () => { if (state.blocked) throw Error('Newer publication'); },
    tag: (tag: string) => state.refs[tag],
    reserve: (tag: string, sha: string) => { if (state.refs[tag]) throw Error('Tag collision'); state.refs[tag] = { object: { type: 'commit', sha } }; },
    create: (tag: string, sha: string, notes: string, draft: boolean) => { const r = { id: state.next++, tag_name: tag, draft, prerelease: channel === 'development' || !draft, assets: [] }; state.releases.push(r); return structuredClone(r); },
    upload: (id: number, tag: string, file: any) => { if (++state.uploads === state.failUpload) throw Error('Upload interrupted'); attach(byId(id), file); },
    removeIncomplete: (id: number) => { for (const r of state.releases) r.assets = r.assets.filter((a: any) => a.id !== id); },
    publish: (id: number, selected: string) => { assert.equal(selected, channel); byId(id).draft = false; state.publications++; },
    download: (tag: string, name: string) => { if (state.failure === 'download') throw Error('CDN unavailable'); const a = state.releases.find((r: any) => r.tag_name === tag)?.assets.find((a: any) => a.name === name); return state.bytes.get(a?.id) ?? Buffer.from('wrong'); },
    pointer: (tag: string, file: any) => { if (state.failure === 'pointer') throw Error('Pointer interrupted'); const r = state.releases.find((r: any) => r.tag_name === tag); r.assets = []; attach(r, file); state.pointers++; },
  };
  return { state, files, remote, provenance, run: () => publishRelease({ info: provenance, files, remote, notes: 'notes' }) };
}
for (const channel of ['development', 'stable']) {
  test(`${channel}: publicación completa y reintento idéntico no suben ni publican dos veces`, () => {
    const f = fixture(channel);
    assert.equal(f.run().assets, 4);
    const counts = [f.state.uploads, f.state.publications, f.state.pointers];
    f.run();
    assert.deepEqual([f.state.uploads, f.state.publications, f.state.pointers], counts);
    assert.equal(f.state.releases[0].prerelease, channel === 'development');
  });
}
test('borrador parcial se recupera sin sobrescribir assets válidos ni reservar otro tag', () => {
  const f = fixture(); f.state.failUpload = 3;
  assert.throws(f.run, /interrupted/);
  assert.equal(f.state.releases[0].draft, true);
  const original = structuredClone(f.state.releases[0].assets);
  f.state.failUpload = 0; f.run();
  assert.deepEqual(f.state.releases[0].assets.slice(0, 2), original);
  assert.equal(f.state.publications, 1);
});
test('tag reservado sin release y borrador vacío son recuperables', () => {
  const f = fixture(); f.remote.reserve(`v${info.version}`, info.sha);
  f.run(); assert.equal(f.state.publications, 1);
});
test('subida starter de cero bytes en borrador se recupera', () => {
  const f = fixture(); f.state.failUpload = 1; assert.throws(f.run);
  f.state.releases[0].assets.push({ id: 100, name: 'installer', state: 'starter', size: 0 });
  f.state.failUpload = 0; f.run(); assert.equal(f.state.publications, 1);
});
for (const failure of ['download', 'pointer']) {
  test(`fallo ${failure} después de publicación conserva la release y recupera el canal`, () => {
    const f = fixture(); f.state.failure = failure; assert.throws(f.run);
    assert.equal(f.state.releases[0].draft, false);
    f.state.failure = ''; f.run(); assert.equal(f.state.publications, 1);
    assert.equal(f.state.pointers, 1);
  });
}
test('assets distintos, tag movido, duplicados y matriz publicada incompleta fallan sin clobber', () => {
  for (const scenario of ['digest', 'tag', 'duplicate', 'missing', 'extra']) {
    const f = fixture(); f.run(); const before = f.state.uploads;
    if (scenario === 'digest') f.state.releases[0].assets[0].digest = 'sha256:wrong';
    if (scenario === 'tag') f.state.refs[`v${info.version}`].object.sha = 'b'.repeat(40);
    if (scenario === 'duplicate') f.state.releases.push(structuredClone(f.state.releases[0]));
    if (scenario === 'missing') f.state.releases[0].assets.pop();
    if (scenario === 'extra') f.state.releases[0].assets.push({ name: 'unknown' });
    assert.throws(f.run); assert.equal(f.state.uploads, before);
  }
});
test('una ejecución que pierde la guardia antes de publicar deja borrador y no toca el canal', () => {
  const f = fixture(); let guards = 0;
  f.remote.guard = () => { if (++guards === 2) throw Error('A newer execution finished'); };
  assert.throws(f.run); assert.equal(f.state.publications, 0); assert.equal(f.state.pointers, 0);
});
test('guardia serializada rechaza ejecución antigua incluso si el canal todavía no avanzó', () => {
  const newer = { ...info, version: '0.2.72-dev.0' };
  const release = { tag_name: `v${newer.version}`, draft: false, assets: [{ name: 'release-info.json', id: 1 }] };
  const options = { releases: [release], asset: () => newer, ancestor: () => {} };
  assert.throws(() => checkChannel(info, options));
  assert.doesNotThrow(() => checkChannel(newer, options));
  assert.throws(() => checkChannel({ ...newer, sha: 'c'.repeat(40) }, options));
  assert.throws(() => checkChannel({ ...newer, version: '0.2.73-dev.0' }, { ...options, ancestor: () => { throw Error('Diverged'); } }));
});
test('carrera entre reserva de tags falla cerrada; reintento bajo el lock recupera', () => {
  const f = fixture(); const original = f.remote.reserve;
  f.remote.reserve = (tag: string, sha: string) => { original(tag, sha); throw Error('Network response lost'); };
  assert.throws(f.run); f.remote.reserve = original; f.run(); assert.equal(f.state.publications, 1);
});
test('procedencia de artefactos exige ejecución main manual, matriz exacta, digest y jobs firmados', () => {
  const run = { id: 42, head_sha: info.sha, path: '.github/workflows/release.yml', head_branch: 'main', event: 'workflow_dispatch', status: 'completed', conclusion: 'failure' };
  const artifacts = targets.map(t => ({ name: `release-${t}`, digest: `sha256:${'a'.repeat(64)}`, expired: false, workflow_run: { id: 42, head_sha: info.sha } }));
  const jobs = targets.map(t => ({ name: `build / build (${t})`, conclusion: 'success', steps: [{ name: 'Verify signature and signed version before publication', conclusion: 'success' }, { name: 'Run actions/upload-artifact@pinned', conclusion: 'success' }] }));
  const validate = (r = run, a = artifacts, j = jobs) => validateArtifactRun(r, a, j, { recovery: true });
  assert.equal(validate().length, 3);
  for (const patch of [{ event: 'pull_request' }, { head_branch: 'feature' }, { status: 'in_progress' }, { path: '.github/workflows/ci.yml' }]) assert.throws(() => validate({ ...run, ...patch }));
  assert.throws(() => validate(run, artifacts.slice(1)));
  for (const patch of [{ expired: true }, { digest: undefined }, { workflow_run: { id: 1, head_sha: info.sha } }]) assert.throws(() => validate(run, [{ ...artifacts[0], ...patch }, ...artifacts.slice(1)]));
  assert.throws(() => validate(run, artifacts, jobs.slice(1)));
});
test('minisign verifica contenido y comentario firmado y rechaza alteraciones, clave y versión ajenas', () => {
  const pair = generateKeyPairSync('ed25519');
  const raw = pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const id = Buffer.from('12345678');
  const key = Buffer.from(`untrusted comment: key\n${Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64')}\n`).toString('base64');
  for (const algorithm of ['ED', 'Ed']) {
    const bytes = Buffer.from('installer');
    const signature = sign(null, algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes, pair.privateKey);
    const comment = `timestamp:1\tfile:installer\tversion:${info.version}`;
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), pair.privateKey);
    const envelope = `untrusted comment: signature\n${Buffer.concat([Buffer.from(algorithm), id, signature]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`;
    const encoded = Buffer.from(envelope).toString('base64');
    verifyPackage(bytes, encoded, key, info.version);
    assert.throws(() => verifyPackage(Buffer.from('tampered'), encoded, key, info.version));
    assert.throws(() => verifyPackage(bytes, encoded, key, '0.2.1'));
    assert.throws(() => verifyPackage(bytes, Buffer.from(envelope.replace('timestamp:1', 'timestamp:2')).toString('base64'), key, info.version));
    assert.throws(() => verifyPackage(bytes, encoded, Buffer.from('invalid').toString('base64'), info.version));
  }
});
test('extracción ZIP rechaza traversal, symlinks, duplicados y procedencia mezclada', () => {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const root = mkdtempSync(join(tmpdir(), 'filigranas-zip-'));
  const extractor = resolve('scripts/release/extract-artifact.py');
  try {
    for (const scenario of ['valid', 'traversal', 'symlink', 'duplicate', 'provenance']) {
      const archive = join(root, `${scenario}.zip`);
      execFileSync(python, ['-c', `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w')\nt='aarch64-apple-darwin'\nz.writestr('release-info.json','{}')\ns=sys.argv[2]\nif s=='traversal': z.writestr('../escaped','x')\nif s=='duplicate': z.writestr('release-info.json','{}')\nif s=='provenance': z.writestr(t+'/release-info.json','{}')\nif s=='symlink':\n i=zipfile.ZipInfo(t+'/'+t+'-link'); i.external_attr=0o120777<<16; z.writestr(i,'/etc/passwd')\nz.writestr(t+'/'+t+'-file','content')\nz.close()`, archive, scenario], { stdio: 'pipe' });
      const args = [extractor, archive, join(root, scenario), targets[0]];
      if (scenario === 'valid') assert.doesNotThrow(() => execFileSync(python, args));
      else assert.throws(() => execFileSync(python, args, { stdio: 'pipe' }));
    }
  } finally { rmSync(root, { force: true, recursive: true }); }
});

test('dos publicaciones intercaladas: la antigua conserva borrador y no pisa el canal de la nueva', () => {
  const f = fixture();
  const newer = { ...info, version: '0.2.72-dev.0' };
  const files = f.files.map(file => ({ ...file, bytes: Buffer.from(file.name === 'release-info.json' ? JSON.stringify(newer) : file.name === 'latest.json' ? JSON.stringify({ version: newer.version }) : file.bytes) }));
  const guard = (next: any) => checkChannel(next, { releases: f.remote.releases(), asset: (id: number) => JSON.parse(f.state.bytes.get(id)), ancestor: () => {} });
  const second = { ...f.remote, guard: () => guard(newer) };
  f.remote.guard = () => guard(info);
  const upload = f.remote.upload;
  let interleaved = false;
  f.remote.upload = (...args: any[]) => {
    upload(...args);
    if (!interleaved) {
      interleaved = true;
      publishRelease({ info: newer, files, notes: 'newer', remote: second });
    }
  };
  assert.throws(f.run, /rollback|duplicate/);
  const channel = f.state.releases.find((r: any) => r.tag_name === 'channel-development');
  assert.equal(JSON.parse(f.state.bytes.get(channel.assets[0].id)).version, newer.version);
  assert.equal(f.state.releases.find((r: any) => r.tag_name === `v${info.version}`).draft, true);
});

test('la comparación semver ordena los identificadores numéricos antes de los alfanuméricos', async () => {
  const { compareSemver } = await import('../scripts/release/check-monotonic.mjs');
  assert.ok(compareSemver('0.2.1-2', '0.2.1-1alpha') < 0);
  assert.ok(compareSemver('0.2.1-alpha', '0.2.1-99') > 0);
});

test('la preparación espera CI pendiente, limita reintentos y no reintenta fallos de código/API', async () => {
  const { waitForCI, PendingCIError, validateSource } = await import('../scripts/release/validate-source.mjs');
  let calls = 0;
  assert.equal(await waitForCI(() => { if (++calls < 3) throw new PendingCIError('queued'); return 'validated'; }, { attempts: 3, pause: async () => {} }), 'validated');
  await assert.rejects(() => waitForCI(() => { throw new PendingCIError('pending'); }, { attempts: 2, pause: async () => {} }));
  calls = 0;
  await assert.rejects(() => waitForCI(() => { calls++; throw Error('API down'); }, { pause: async () => {} }));
  assert.equal(calls, 1);
  assert.throws(() => validateSource({ channel: 'development', revision: info.sha, ref: 'refs/heads/main', candidate: '', git: () => '', asset: () => {}, api: (route: string) => !route ? { visibility: 'public' } : { workflow_runs: [{ head_sha: info.sha, head_branch: 'main', event: 'push', status: 'in_progress' }] } }), PendingCIError);
});
