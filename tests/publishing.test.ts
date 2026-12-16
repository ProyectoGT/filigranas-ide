import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { publishRelease, digest } from '../scripts/release/publish.mjs';
import { checkChannel } from '../scripts/release/channel-guard.mjs';
import { verifyPackage, targets } from '../scripts/release/verify-artifacts.mjs';
import { validateArtifactRun } from '../scripts/release/download-artifacts.mjs';
import { rotationInfo } from '../scripts/release/updater-channels.mjs';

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

test('un cliente antiguo conserva el puente y el canal nuevo avanza tras un fallo parcial', () => {
  const fixtures = JSON.parse(readFileSync('src-tauri/tests/updater-rotation.json', 'utf8'));
  const keyA = fixtures.bridge.publicKey;
  const keyB = fixtures.rotated.publicKey;
  const bridgeRotation = rotationInfo({ pubkey: keyA, channelGeneration: 2, channelBridge: true, rotationPubkeys: [keyB] });
  const activeRotation = rotationInfo({ pubkey: keyB, channelGeneration: 2 });
  for (const channel of ['development', 'stable']) {
    const f = fixture(channel);
    f.run();
    const version = (n: number) => '0.2.' + n + (channel === 'development' ? '-dev.0' : '');
    const bridge = { ...f.provenance, version: version(90), sha: 'b'.repeat(40), rotation: bridgeRotation };
    const rotated = { ...f.provenance, version: version(91), sha: 'c'.repeat(40), rotation: activeRotation };
    const guard = (next: any) => checkChannel(next, {
      releases: f.remote.releases(),
      asset: (id: number) => JSON.parse(f.state.bytes.get(id)),
      ancestor: () => {},
      updater: () => ({ pubkey: keyA }),
    });
    const filesFor = (next: any) => f.files.map(file => ({ ...file, bytes: Buffer.from(
      file.name === 'release-info.json' ? JSON.stringify(next) : file.name === 'latest.json' ? JSON.stringify({ version: next.version }) : file.bytes,
    ) }));
    const run = (next: any) => publishRelease({
      info: next, files: filesFor(next), notes: 'rotación',
      remote: { ...f.remote, guard: () => guard(next) },
    });
    const previous = 'channel-' + channel;
    const active = previous + '-v2';
    const current = (tag: string) => JSON.parse(f.remote.download(tag, 'latest.json')).version;

    assert.throws(() => run(rotated), /bridge to both/);
    const wrongBridge = { ...bridge, rotation: rotationInfo({ pubkey: keyB, channelGeneration: 2, channelBridge: true, rotationPubkeys: [keyA] }) };
    assert.throws(() => run(wrongBridge), /previous channel key/);
    const write = f.remote.pointer;
    f.remote.pointer = (tag: string, file: any) => {
      if (tag === previous) throw Error('Legacy pointer interrupted');
      write(tag, file);
    };
    assert.throws(() => run(bridge), /interrupted/);
    assert.equal(current(previous), f.provenance.version);
    assert.equal(current(active), bridge.version);
    assert.throws(() => run(rotated), /bridge to both/);

    f.remote.pointer = (tag: string, file: any) => {
      if (tag === previous) {
        f.state.releases.find((r: any) => r.tag_name === previous).assets = [{ name: 'latest.json', state: 'starter', size: 0 }];
        throw Error('Legacy clobber interrupted after deletion');
      }
      write(tag, file);
    };
    assert.throws(() => run(bridge), /after deletion/);
    assert.throws(() => run(rotated), /bridge to both/);
    f.remote.pointer = write;
    run(bridge);
    assert.equal(current(previous), bridge.version);
    assert.equal(current(active), bridge.version);
    assert.throws(() => run({ ...rotated, rotation: rotationInfo({ pubkey: keyA, channelGeneration: 2 }) }), /not trusted/);
    assert.throws(() => publishRelease({ info: rotated, files: filesFor({ ...rotated, rotation: bridgeRotation }), notes: '', remote: f.remote }), /provenance/);
    run(rotated);
    assert.equal(current(previous), bridge.version);
    assert.equal(current(active), rotated.version);
    const pointers = f.state.pointers;
    run(rotated);
    assert.equal(f.state.pointers, pointers);
    assert.throws(() => run({ ...f.provenance, version: version(92), sha: 'd'.repeat(40) }), /generation rollback/);

    const legacy = f.state.releases.find((r: any) => r.tag_name === previous);
    legacy.assets[0].digest = 'sha256:unmatched';
    assert.throws(() => run({ ...rotated, version: version(92), sha: 'd'.repeat(40) }), /manifest differs/);
  }
});

test('la primera publicación de Estable puede sembrar los dos canales con el puente', () => {
  const fixtures = JSON.parse(readFileSync('src-tauri/tests/updater-rotation.json', 'utf8'));
  const bridge = {
    ...info, channel: 'stable', version: '0.2.90',
    rotation: rotationInfo({
      pubkey: fixtures.bridge.publicKey,
      channelGeneration: 2,
      channelBridge: true,
      rotationPubkeys: [fixtures.rotated.publicKey],
    }),
  };
  assert.doesNotThrow(() => checkChannel(bridge, { releases: [], asset: () => assert.fail(), ancestor: () => {} }));
  assert.throws(() => checkChannel({ ...bridge, rotation: { ...bridge.rotation, generation: 3 } }, {
    releases: [], asset: () => assert.fail(), ancestor: () => {},
  }), /Previous updater channel is missing/);
});



test('el controlador y la sonda leen la clave del tag seleccionado, incluso tras el cambio de clave', () => {
  const fixtures = JSON.parse(readFileSync('src-tauri/tests/updater-rotation.json', 'utf8'));
  const scripts = resolve('scripts/release');
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-updater-routing-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const files = (config: object) => {
    writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), JSON.stringify({ bundle: {}, plugins: { updater: config } }));
    git('add', 'src-tauri/tauri.conf.json');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'updater');
    return git('rev-parse', 'HEAD');
  };
  try {
    mkdirSync(join(dir, 'src-tauri'));
    git('init', '-q');
    const configA = { pubkey: fixtures.bridge.publicKey, channelGeneration: 2, channelBridge: true, rotationPubkeys: [fixtures.rotated.publicKey] };
    const bridgeSha = files(configA);
    git('tag', 'v0.2.90-dev.0', bridgeSha);
    const configB = { pubkey: fixtures.rotated.publicKey, channelGeneration: 2 };
    const rotatedSha = files(configB);
    git('tag', 'v0.2.91-dev.0', rotatedSha);
    const output = join(dir, 'probe-env');
    const probe = (version: string, generation: string) => {
      writeFileSync(output, '');
      execFileSync(process.execPath, [join(scripts, 'updater-probe.mjs')], {
        cwd: dir, stdio: 'pipe', env: { ...process.env, RELEASE_PROBE_VERSION: version, RELEASE_PROBE_CHANNEL: 'development', RELEASE_PROBE_GENERATION: generation, GITHUB_ENV: output },
      });
      return readFileSync(output, 'utf8').trim().split('\n');
    };
    assert.deepEqual(probe('0.2.90-dev.0', '1'), [
      'RELEASE_PROBE_ENDPOINT=https://github.com/ProyectoGT/filigranas-ide/releases/download/channel-development/latest.json',
      'FILIGRANAS_UPDATER_PUBLIC_KEY=' + configA.pubkey,
    ]);
    assert.deepEqual(probe('0.2.91-dev.0', '2'), [
      'RELEASE_PROBE_ENDPOINT=https://github.com/ProyectoGT/filigranas-ide/releases/download/channel-development-v2/latest.json',
      'FILIGRANAS_UPDATER_PUBLIC_KEY=' + configB.pubkey,
    ]);
    assert.throws(() => probe('0.2.91-dev.0', '1'), /does not publish to this channel/);

    writeFileSync(join(dir, 'package.json'), '{}');
    for (const file of ['Cargo.toml', 'Cargo.lock']) writeFileSync(join(dir, 'src-tauri', file), 'name = "filigranas"\nversion = "0.1.0"\n');
    execFileSync(process.execPath, [join(scripts, 'prepare.mjs'), '--source-config'], {
      cwd: dir, env: { ...process.env, CHANNEL: 'development', RELEASE_SEQUENCE: '90', RELEASE_SOURCE_SHA: bridgeSha, GITHUB_OUTPUT: '', FILIGRANAS_UPDATER_PUBLIC_KEY: '' },
    });
    const packaged = JSON.parse(readFileSync(join(dir, 'release-info.json'), 'utf8'));
    assert.equal(packaged.sha, bridgeSha);
    assert.deepEqual(packaged.rotation, rotationInfo(configA));
  } finally {
    const resolved = realpathSync(dir);
    assert.equal(dirname(resolved), realpathSync(tmpdir()));
    assert.ok(basename(resolved).startsWith('filigranas-updater-routing-'));
    rmSync(resolved, { recursive: true, force: true });
  }
});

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
