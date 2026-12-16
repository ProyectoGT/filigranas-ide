// RF-19 / LAR-10 / CA-11: publicación atada al SHA validado, fallo explícito sin
// efectos públicos parciales y verificación de paquetes. Determinista: sin red,
// sin `gh`, sin binarios externos salvo `python3` y `git` locales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { digest, publishRelease } from '../scripts/release/publish.mjs';
import { validateReleaseBytes, verifyPlatformSignatures } from '../scripts/release/verify-public-release.mjs';
import { assessRecovery, assertRecoveryCurrent } from '../scripts/release/recover-run.mjs';
import { verifyPlatformFile } from '../scripts/release/verify-platform-signatures.mjs';
import { checkPlatformProof, platformProofName } from '../scripts/release/platform-signature-proof.mjs';

const scripts = resolve('scripts/release');
const python = process.platform === 'win32' ? 'python' : 'python3';
const SHA = 'a'.repeat(40);
const tempDir = (prefix: string) => mkdtempSync(join(tmpdir(), `filigranas-rf19-${prefix}-`));
const py = (args: string[], options: any = {}) => spawnSync(python, args, { encoding: 'utf8', ...options });

// ---------- publishRelease: borrador nunca público si falla un hash o el SHA ----------
function remoteFixture(info: any) {
  const state: any = { releases: [], refs: {}, bytes: new Map(), calls: [] as string[], publications: 0, pointers: 0, next: 1, corrupt: '', onUpload: null };
  const attach = (r: any, name: string, bytes: Buffer) => {
    const a = { id: state.next++, name, size: bytes.length, digest: digest(bytes), state: 'uploaded' };
    r.assets.push(a); state.bytes.set(a.id, bytes);
  };
  const byTag = (tag: string) => state.releases.find((r: any) => r.tag_name === tag);
  const remote: any = {
    guard: () => {},
    releases: () => structuredClone(state.releases),
    tag: (tag: string) => state.refs[tag],
    reserve: (tag: string, sha: string) => { state.calls.push('reserve'); state.refs[tag] = { object: { type: 'commit', sha } }; },
    create: (tag: string, sha: string, notes: string, draft: boolean) => {
      state.calls.push(`create:${tag}`);
      const r = { id: state.next++, tag_name: tag, draft, prerelease: info.channel === 'development' || !draft, assets: [] };
      state.releases.push(r); return structuredClone(r);
    },
    upload: (id: number, tag: string, file: any) => {
      state.calls.push(`upload:${file.name}`);
      attach(state.releases.find((r: any) => r.id === id), file.name, file.name === state.corrupt ? Buffer.from('bytes alterados en tránsito') : file.bytes);
      state.onUpload?.(file);
    },
    removeIncomplete: () => { state.calls.push('remove'); },
    publish: (id: number) => { state.releases.find((r: any) => r.id === id).draft = false; state.publications++; },
    download: (tag: string, name: string) => state.bytes.get(byTag(tag)?.assets.find((a: any) => a.name === name)?.id) ?? Buffer.alloc(0),
    pointer: (tag: string, file: any) => { const r = byTag(tag); r.assets = []; attach(r, file.name, file.bytes); state.pointers++; },
  };
  return { state, remote };
}
const releaseFiles = (info: any, overrides: Record<string, any> = {}) => ['installer.exe', 'latest.json', 'release-info.json', 'SHASUMS256.txt'].map(name => {
  const value = overrides[name] ?? (name === 'release-info.json' ? JSON.stringify(info) : name === 'latest.json' ? JSON.stringify({ version: info.version, platforms: {} }) : name);
  return { name, path: name, bytes: Buffer.from(value) };
});
const devInfo = { version: '0.2.90-dev.0', channel: 'development', sha: SHA };

test('RF-19: la procedencia empaquetada debe coincidir con el SHA, versión y canal validados antes de reservar el tag', () => {
  const cases: Record<string, any> = {
    'otro SHA': { 'release-info.json': JSON.stringify({ ...devInfo, sha: 'b'.repeat(40) }) },
    'otra versión': { 'release-info.json': JSON.stringify({ ...devInfo, version: '0.2.89-dev.0' }) },
    'otro canal': { 'release-info.json': JSON.stringify({ ...devInfo, channel: 'stable' }) },
    'procedencia ilegible': { 'release-info.json': 'no es JSON' },
    'manifiesto de otra versión': { 'latest.json': JSON.stringify({ version: '0.2.89-dev.0', platforms: {} }) },
  };
  for (const [scenario, overrides] of Object.entries(cases)) {
    const { state, remote } = remoteFixture(devInfo);
    assert.throws(() => publishRelease({ info: devInfo, files: releaseFiles(devInfo, overrides), notes: 'n', remote }), /provenance|manifest/i, scenario);
    assert.deepEqual(state.calls, [], `${scenario}: ningún efecto remoto`);
    assert.deepEqual(state.refs, {});
  }
  const { remote } = remoteFixture(devInfo);
  assert.doesNotThrow(() => publishRelease({ info: devInfo, files: releaseFiles(devInfo), notes: 'n', remote }));
});

test('RF-19: un digest SHA-256 remoto distinto tras la subida deja el borrador sin publicar ni mover el canal; el reintento no sobrescribe', () => {
  const { state, remote } = remoteFixture(devInfo);
  state.corrupt = 'installer.exe';
  assert.throws(() => publishRelease({ info: devInfo, files: releaseFiles(devInfo), notes: 'n', remote }), /integrity/);
  assert.equal(state.releases.length, 1);
  assert.equal(state.releases[0].draft, true);
  assert.equal(state.publications, 0);
  assert.equal(state.pointers, 0);
  state.corrupt = ''; state.calls.length = 0;
  assert.throws(() => publishRelease({ info: devInfo, files: releaseFiles(devInfo), notes: 'n', remote }), /Existing asset differs: installer\.exe/);
  assert.deepEqual(state.calls, [], 'no sube, no borra y no crea otra release');
  assert.equal(state.publications, 0);
});

test('RF-19: si el tag remoto se mueve durante la subida, el borrador no se publica', () => {
  const { state, remote } = remoteFixture(devInfo);
  state.onUpload = (file: any) => { if (file.name === 'SHASUMS256.txt') state.refs[`v${devInfo.version}`].object.sha = 'c'.repeat(40); };
  assert.throws(() => publishRelease({ info: devInfo, files: releaseFiles(devInfo), notes: 'n', remote }), /validated source/);
  assert.equal(state.releases[0].draft, true);
  assert.equal(state.publications + state.pointers, 0);
});

test('RF-19: un tag que no se puede resolver tras reservarlo falla con un error explícito', () => {
  const { state, remote } = remoteFixture(devInfo);
  remote.reserve = () => { state.calls.push('reserve'); };
  assert.throws(() => publishRelease({ info: devInfo, files: releaseFiles(devInfo), notes: 'n', remote }), /Release tag does not point to the validated source/);
  assert.deepEqual(state.calls, ['reserve']);
});

test('RF-19: la recuperación idéntica tras publicar no duplica releases, subidas ni punteros', () => {
  for (const info of [devInfo, { version: '0.2.91', channel: 'stable', sha: SHA }]) {
    const { state, remote } = remoteFixture(info);
    const run = () => publishRelease({ info, files: releaseFiles(info), notes: 'n', remote });
    run();
    const snapshot = JSON.stringify([state.releases, state.calls, state.publications, state.pointers]);
    run(); run();
    assert.equal(JSON.stringify([state.releases, state.calls, state.publications, state.pointers]), snapshot);
    assert.equal(state.releases.filter((r: any) => r.tag_name === `v${info.version}`).length, 1);
  }
});

// ---------- verify-public-release: matriz CA-11, hashes, versión y firmas ----------
function signer() {
  const pair = generateKeyPairSync('ed25519');
  const raw = pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const id = Buffer.from('rf19-key');
  const key = Buffer.from(`untrusted comment: key\n${Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64')}\n`).toString('base64');
  const signFor = (bytes: Buffer, version: string) => {
    const signature = sign(null, createHash('blake2b512').update(bytes).digest(), pair.privateKey);
    const comment = `timestamp:1\tfile:pkg\tversion:${version}`;
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), pair.privateKey);
    return Buffer.from(`untrusted comment: sig\n${Buffer.concat([Buffer.from('ED'), id, signature]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`).toString('base64');
  };
  return { key, signFor };
}
function publicRelease(version = '0.2.92') {
  const { key, signFor } = signer();
  const info = { version, channel: 'stable', sha: SHA };
  const files = new Map<string, Buffer>();
  const platforms: any = {};
  const packages: Record<string, string> = {
    'darwin-aarch64': 'aarch64-apple-darwin-Filigranas.app.tar.gz',
    'darwin-x86_64': 'x86_64-apple-darwin-Filigranas.app.tar.gz',
    'windows-x86_64': `x86_64-pc-windows-msvc-Filigranas_${version}_x64-setup.exe`,
  };
  for (const [platform, name] of Object.entries(packages)) {
    const bytes = Buffer.from(`paquete ${name}`);
    files.set(name, bytes);
    files.set(`${name}.sig`, Buffer.from(signFor(bytes, version)));
    platforms[platform] = { signature: signFor(bytes, version), url: `https://github.com/ProyectoGT/filigranas-ide/releases/download/v${version}/${name}` };
  }
  files.set(`aarch64-apple-darwin-Filigranas_${version}_aarch64.dmg`, Buffer.from('dmg arm'));
  files.set(`x86_64-apple-darwin-Filigranas_${version}_x64.dmg`, Buffer.from('dmg intel'));
  // La firma se recalcula por llamada; el .sig publicado es el del manifiesto.
  for (const [platform, name] of Object.entries(packages)) files.set(`${name}.sig`, Buffer.from(platforms[platform].signature));
  const manifest = { version, notes: 'n', pub_date: '2026-12-13T00:00:00Z', platforms };
  files.set('latest.json', Buffer.from(JSON.stringify(manifest)));
  files.set('release-info.json', Buffer.from(JSON.stringify(info)));
  const shasums = () => [...files.entries()].filter(([n]) => n !== 'SHASUMS256.txt').map(([n, b]) => `${digest(b).slice(7)}  ${n}`).sort().join('\n') + '\n';
  files.set('SHASUMS256.txt', Buffer.from(shasums()));
  return { info, manifest, files, key, shasums };
}

test('CA-11: la verificación pública acepta la matriz exacta y rechaza hash, versión, plataforma, URL o firma ajenos', () => {
  const ok = publicRelease();
  assert.doesNotThrow(() => validateReleaseBytes(ok.info, ok.manifest, ok.files, ok.key));
  const mutations: Record<string, (r: ReturnType<typeof publicRelease>) => void> = {
    'dmg alterado tras SHASUMS': r => r.files.set('x86_64-apple-darwin-Filigranas_0.2.92_x64.dmg', Buffer.from('otro')),
    'falta el dmg Intel': r => { r.files.delete('x86_64-apple-darwin-Filigranas_0.2.92_x64.dmg'); r.files.set('SHASUMS256.txt', Buffer.from(r.shasums())); },
    'asset extra': r => { r.files.set('linux.AppImage', Buffer.from('x')); },
    'manifiesto de otra versión': r => { r.manifest.version = '0.2.91'; },
    'plataforma Linux no soportada (DEC-09)': r => { r.manifest.platforms['linux-x86_64'] = r.manifest.platforms['windows-x86_64']; },
    'URL de otro repositorio': r => { r.manifest.platforms['darwin-x86_64'].url = r.manifest.platforms['darwin-x86_64'].url.replace('ProyectoGT', 'Otro'); },
    'firmas cruzadas entre plataformas': r => { const a = r.manifest.platforms['darwin-aarch64']; r.manifest.platforms['darwin-aarch64'] = { ...a, signature: r.manifest.platforms['darwin-x86_64'].signature }; },
    'paquete sustituido con SHASUMS regenerado': r => { r.files.set('aarch64-apple-darwin-Filigranas.app.tar.gz', Buffer.from('malicioso')); r.files.set('SHASUMS256.txt', Buffer.from(r.shasums())); },
    'fecha inválida': r => { r.manifest.pub_date = 'mañana'; },
  };
  for (const [scenario, mutate] of Object.entries(mutations)) {
    const r = publicRelease();
    mutate(r);
    assert.throws(() => validateReleaseBytes(r.info, r.manifest, r.files, r.key), undefined, scenario);
  }
});

test('CA-11: Authenticode exige una firma válida en el propio instalador', () => {
  const { files } = publicRelease();
  let temporaryFile = '';
  let status = 'Valid:Authenticode';
  const run = (command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
    assert.equal(command, 'powershell.exe');
    assert.match(args.at(-1) ?? '', /Get-AuthenticodeSignature -LiteralPath/);
    temporaryFile = options.env.FILIGRANAS_SIGNATURE_FILE ?? '';
    assert.deepEqual(readFileSync(temporaryFile), files.get('x86_64-pc-windows-msvc-Filigranas_0.2.92_x64-setup.exe'));
    return status;
  };
  assert.deepEqual(verifyPlatformSignatures(files, { platform: 'win32', run }), ['x86_64-pc-windows-msvc-Filigranas_0.2.92_x64-setup.exe']);
  assert.equal(existsSync(temporaryFile), false);
  for (const bad of ['NotSigned:None', 'HashMismatch:Authenticode', 'Valid:Catalog']) {
    status = bad;
    assert.throws(() => verifyPlatformSignatures(files, { platform: 'win32', run }), /Invalid Authenticode signature/);
    assert.equal(existsSync(temporaryFile), false);
  }
});

test('CA-11: macOS exige firma, Gatekeeper y notarización en los dos DMG', () => {
  const { files } = publicRelease();
  const calls: string[] = [];
  const paths = new Set<string>();
  const run = (command: string, args: string[]) => {
    const path = args.at(-1) ?? '';
    paths.add(path);
    calls.push(command);
    return '';
  };
  assert.equal(verifyPlatformSignatures(files, { platform: 'darwin', run }).length, 2);
  assert.deepEqual(calls, ['codesign', 'spctl', 'xcrun', 'codesign', 'spctl', 'xcrun']);
  assert.equal(paths.size, 2);
  const missingTicket = (command: string, args: string[]) => {
    run(command, args);
    if (command === 'xcrun') throw Error('ticket missing');
    return '';
  };
  assert.throws(() => verifyPlatformSignatures(files, { platform: 'darwin', run: missingTicket }), /ticket missing/);
  assert.ok([...paths].every(path => !existsSync(path)));
  assert.throws(() => verifyPlatformSignatures(files, { platform: 'linux', run }), /requires Windows or macOS/);
});

test('CA-11: el .app del actualizador exige firma profunda, Gatekeeper y ticket', () => {
  const app = 'Filigranas.app';
  const calls: string[][] = [];
  verifyPlatformFile(app, { platform: 'darwin', run: (command: string, args: string[]) => {
    calls.push([command, ...args]);
    return '';
  } });
  assert.deepEqual(calls, [
    ['codesign', '--verify', '--deep', '--strict', app],
    ['spctl', '--assess', '--type', 'execute', app],
    ['xcrun', 'stapler', 'validate', app],
  ]);
});

test('CA-11: la evidencia de plataforma está vinculada al paquete y al controlador', () => {
  const temp = tempDir('platform-proof');
  try {
    const target = 'x86_64-pc-windows-msvc';
    const name = target + '-Filigranas_0.2.92_x64-setup.exe';
    const info = { channel: 'stable', version: '0.2.92', build_run_id: '13', controller_sha: SHA };
    const dir = join(temp, target);
    const artifact = join(dir, name);
    const proof = join(dir, platformProofName(target));
    const bytes = Buffer.from('installed bytes');
    mkdirSync(dir);
    writeFileSync(artifact, bytes);
    writeFileSync(proof, JSON.stringify({
      target, version: info.version, run: info.build_run_id, controller: SHA,
      files: [{ name, sha256: createHash('sha256').update(bytes).digest('hex') }],
    }));
    assert.equal(checkPlatformProof(temp, info, target), proof);
    assert.throws(() => checkPlatformProof(temp, { ...info, build_run_id: '14' }, target), /proof differs/);
    assert.throws(() => checkPlatformProof(temp, { ...info, controller_sha: 'b'.repeat(40) }, target), /proof differs/);
    writeFileSync(artifact, 'altered bytes');
    assert.throws(() => checkPlatformProof(temp, info, target), /proof differs/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

// ---------- recover-run: recuperación sólo ante fallo de asignación, nunca tras publicar ----------
const recoveryRun = { id: 7, path: '.github/workflows/release.yml', status: 'completed', run_attempt: 1, head_branch: 'main', event: 'workflow_dispatch', head_sha: SHA };
const macJob = { id: 11, name: 'build / build (aarch64-apple-darwin)', labels: ['macos-15'], runner_name: null, conclusion: 'failure', steps: [], check_run_url: 'https://api/check-runs/99' };
const allocation = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }];
const assess = (patch: any = {}) => assessRecovery({ run: recoveryRun, jobs: [macJob], releases: [], annotations: () => allocation, ...patch });

test('RF-19: la recuperación de una ejecución sólo reintenta fallos de asignación macOS y se bloquea si la publicación pudo empezar', () => {
  assert.deepEqual(assess().map((j: any) => j.id), [11]);
  const rejected: Record<string, any> = {
    'workflow ajeno': { run: { ...recoveryRun, path: '.github/workflows/otro.yml' } },
    'ejecución en curso': { run: { ...recoveryRun, status: 'in_progress' } },
    'tercer intento': { run: { ...recoveryRun, run_attempt: 3 } },
    'rama ajena': { run: { ...recoveryRun, head_branch: 'feature' } },
    'publicación iniciada': { jobs: [macJob, { name: 'publish', steps: [{ name: 'checkout' }], conclusion: 'cancelled' }] },
    'borrador existente': { releases: [{ tag_name: 'v0.2.7-dev.0', draft: true }] },
    'fallo de código': { annotations: () => [{ message: 'Process completed with exit code 1' }] },
    'job con runner asignado': { jobs: [{ ...macJob, runner_name: 'GitHub Actions 1' }] },
    'job Linux': { jobs: [{ ...macJob, labels: ['ubuntu-24.04'] }] },
  };
  for (const [scenario, patch] of Object.entries(rejected)) assert.throws(() => assess(patch), undefined, scenario);
});

test('RF-19: aplicar la recuperación exige que main y el workflow sigan en el SHA de la ejecución', () => {
  const current = { run: recoveryRun, workflowSource: 'node scripts/release/channel-guard.mjs', branchSha: SHA };
  assert.doesNotThrow(() => assertRecoveryCurrent(current));
  assert.throws(() => assertRecoveryCurrent({ ...current, branchSha: 'b'.repeat(40) }), /Obsolete/);
  assert.throws(() => assertRecoveryCurrent({ ...current, workflowSource: 'legacy' }), /Legacy/);
  const prRun = { ...recoveryRun, path: '.github/workflows/ci.yml', event: 'pull_request', head_branch: 'feature', pull_requests: [{ number: 5 }] };
  assert.doesNotThrow(() => assertRecoveryCurrent({ run: prRun, pr: { state: 'open', head: { sha: SHA } } }));
  assert.throws(() => assertRecoveryCurrent({ run: prRun, pr: { state: 'closed', head: { sha: SHA } } }), /Obsolete PR/);
  assert.throws(() => assertRecoveryCurrent({ run: { ...prRun, pull_requests: [] } }), /PR provenance/);
});

// ---------- prepare.mjs: versión monótona sólo a partir de una secuencia canónica ----------
test('RF-19: la preparación rechaza secuencias no canónicas que alterarían la versión publicada', () => {
  const dir = tempDir('prepare');
  try {
    mkdirSync(join(dir, 'src-tauri'));
    const reset = () => {
      writeFileSync(join(dir, 'package.json'), '{"version":"0.1.0"}');
      writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), '{"version":"0.1.0","bundle":{}}');
      for (const file of ['Cargo.toml', 'Cargo.lock']) writeFileSync(join(dir, 'src-tauri', file), 'name = "filigranas"\nversion = "0.1.0"\n');
    };
    const prepare = (sequence: string) => { reset(); return spawnSync(process.execPath, [join(scripts, 'prepare.mjs')], { cwd: dir, encoding: 'utf8', env: { ...process.env, CHANNEL: 'development', RELEASE_SEQUENCE: sequence, RELEASE_SOURCE_SHA: SHA, GITHUB_OUTPUT: '', GITHUB_RUN_ID: '' } }); };
    assert.equal(prepare('14').status, 0);
    assert.equal(JSON.parse(readFileSync(join(dir, 'release-info.json'), 'utf8')).version, '0.2.14-dev.0');
    for (const sequence of ['1e3', '0x10', '014', '14.0', ' 14', '0', '-1']) {
      rmSync(join(dir, 'release-info.json'), { force: true });
      assert.notEqual(prepare(sequence).status, 0, sequence);
      assert.equal(existsSync(join(dir, 'release-info.json')), false, `${sequence}: sin procedencia parcial`);
      assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version, '0.1.0', `${sequence}: sin versión parcial`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- extract-artifact.py: corrupción, destino y restos parciales ----------
const ZIP_SCRIPT = `
import sys, zipfile
path, scenario, target = sys.argv[1:4]
with zipfile.ZipFile(path, 'w', zipfile.ZIP_STORED) as z:
    z.writestr('release-info.json', '{bad' if scenario == 'bad-json' else '{"version":"0.2.1"}')
    z.writestr(target + '/' + target + '-Filigranas.app.tar.gz', 'contenido-del-paquete')
    if scenario == 'late-traversal':
        z.writestr('../fuera', 'x')
    if scenario == 'foreign-target':
        z.writestr('x86_64-pc-windows-msvc/x86_64-pc-windows-msvc-setup.exe', 'x')
if scenario == 'crc':
    data = open(path, 'rb').read().replace(b'contenido-del-paquete', b'CONTENIDO-DEL-PAQUETE', 1)
    open(path, 'wb').write(data)
`;
test('CA-11: la extracción de artefactos falla sin dejar restos ante corrupción, procedencia ilegible o destino ajeno', () => {
  const root = tempDir('extract');
  const target = 'aarch64-apple-darwin';
  try {
    for (const scenario of ['valid', 'crc', 'bad-json', 'late-traversal', 'foreign-target']) {
      const archive = join(root, `${scenario}.zip`);
      assert.equal(py(['-c', ZIP_SCRIPT, archive, scenario, target]).status, 0);
      const output = join(root, `out-${scenario}`);
      mkdirSync(output);
      const result = py([join(scripts, 'extract-artifact.py'), archive, output, target]);
      if (scenario === 'valid') {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(readFileSync(join(output, target, `${target}-Filigranas.app.tar.gz`), 'utf8'), 'contenido-del-paquete');
      } else {
        assert.notEqual(result.status, 0, scenario);
        assert.equal(existsSync(join(output, target)), false, `${scenario}: sin extracción parcial`);
      }
    }
    // Un destino fuera de la matriz no puede escapar de la carpeta de salida.
    const archive = join(root, 'valid.zip');
    const output = join(root, 'out-escape');
    mkdirSync(output);
    for (const foreign of ['../escape', 'x86_64-unknown-linux-gnu']) {
      assert.notEqual(py([join(scripts, 'extract-artifact.py'), archive, output, foreign]).status, 0, foreign);
    }
    assert.equal(existsSync(join(root, 'escape')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------- verify-package-metadata.py: bundle macOS y PE Windows ----------
const TAR_SCRIPT = `
import io, plistlib, struct, sys, tarfile
path, scenario, version = sys.argv[1:4]
cpu = 0x01000007 if scenario == 'wrong-arch' else 0x0100000C
plist = plistlib.dumps({'CFBundleShortVersionString': '0.2.0' if scenario == 'wrong-version' else version,
                        'CFBundleIdentifier': 'com.otra.app' if scenario == 'wrong-id' else 'com.filigranas.ide'})
binary = struct.pack('<II', 0xFEEDFACF, cpu) + b'\\0' * 24
members = [('Filigranas.app/Contents/Info.plist', plist)]
if scenario != 'missing-binary':
    members.append(('Filigranas.app/Contents/MacOS/filigranas', binary))
if scenario == 'duplicate-plist':
    members.append(('Otra.app/Contents/Info.plist', plist))
with tarfile.open(path, 'w:gz') as archive:
    for name, data in members:
        info = tarfile.TarInfo(name); info.size = len(data); archive.addfile(info, io.BytesIO(data))
if scenario == 'truncated':
    data = open(path, 'rb').read(); open(path, 'wb').write(data[: len(data) // 2])
`;
function peFile(path: string, version: string, machine = 0x8664) {
  const header = Buffer.alloc(0x100);
  header.write('MZ', 0, 'latin1');
  header.writeUInt32LE(0x80, 0x3C);
  header.write('PE\0\0', 0x80, 'latin1');
  header.writeUInt16LE(machine, 0x84);
  const field = (key: string, value: string) => Buffer.concat([Buffer.from(`${key}\0`, 'utf16le'), Buffer.from(value, 'utf16le'), Buffer.from([0, 0])]);
  writeFileSync(path, Buffer.concat([header, field('FileVersion', version), field('ProductVersion', version)]));
}
test('CA-11: los metadatos del paquete rechazan versión, identidad, arquitectura, corrupción y plataforma no soportada', () => {
  const dir = tempDir('metadata');
  const version = '0.2.93';
  const verify = (file: string, target: string, expected = version, extra: string[] = []) => py([join(scripts, 'verify-package-metadata.py'), file, target, expected, ...extra]);
  try {
    for (const scenario of ['valid', 'wrong-version', 'wrong-id', 'wrong-arch', 'missing-binary', 'duplicate-plist', 'truncated']) {
      const file = join(dir, `${scenario}.tar.gz`);
      assert.equal(py(['-c', TAR_SCRIPT, file, scenario, version]).status, 0);
      const result = verify(file, 'aarch64-apple-darwin');
      if (scenario === 'valid') assert.equal(result.status, 0, result.stderr);
      else assert.notEqual(result.status, 0, scenario);
    }
    // El mismo bundle arm64 no vale para el destino Intel.
    assert.notEqual(verify(join(dir, 'valid.tar.gz'), 'x86_64-apple-darwin').status, 0);

    const exe = join(dir, 'setup.exe');
    peFile(exe, version);
    assert.equal(verify(exe, 'x86_64-pc-windows-msvc').status, 0);
    assert.notEqual(verify(exe, 'x86_64-pc-windows-msvc', '0.2.92').status, 0, 'versión ajena');
    peFile(join(dir, 'arm.exe'), version, 0xAA64);
    assert.notEqual(verify(join(dir, 'arm.exe'), 'x86_64-pc-windows-msvc').status, 0, 'PE ARM64');
    peFile(join(dir, 'x86.exe'), version, 0x14C);
    assert.notEqual(verify(join(dir, 'x86.exe'), 'x86_64-pc-windows-msvc', version, ['--binary']).status, 0, 'binario nativo de 32 bits');
    writeFileSync(join(dir, 'short.exe'), 'MZ');
    assert.notEqual(verify(join(dir, 'short.exe'), 'x86_64-pc-windows-msvc').status, 0, 'PE truncado');
    // Plataformas fuera de la matriz vigente (Linux pendiente de DEC-09, Windows ARM) se rechazan explícitamente.
    for (const target of ['x86_64-unknown-linux-gnu', 'aarch64-pc-windows-msvc', 'desconocido']) {
      const result = verify(exe, target);
      assert.notEqual(result.status, 0, target);
      assert.match(result.stderr, /Unsupported release target/, target);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- profile-snapshot.py: respaldo coherente o nada ----------
const DB_SCRIPT = `
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT)')
c.execute('CREATE TABLE messages (id INTEGER PRIMARY KEY, session TEXT, body TEXT)')
c.executemany('INSERT INTO sessions VALUES (?, ?)', [('s1', 'privado'), ('s2', 'otro')])
c.executemany('INSERT INTO messages (session, body) VALUES (?, ?)', [('s1', 'conversación secreta'), ('s2', 'hola')])
c.commit(); c.close()
`;
test('A→B: el respaldo del perfil es privado, no filtra conversaciones y detecta filas perdidas tras actualizar', () => {
  const dir = tempDir('profile');
  const tool = join(scripts, 'profile-snapshot.py');
  try {
    const db = join(dir, 'filigranas.db');
    assert.equal(py(['-c', DB_SCRIPT, db]).status, 0);
    const before = join(dir, 'antes');
    const first = py([tool, 'snapshot', '--database', db, '--output', before]);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(JSON.parse(first.stdout), { integrity: 'ok', tables: 2, rows: 4, directory: before });
    // Windows no aplica bits POSIX con chmod (siempre 0o666); allí la ACL NTFS queda N/V.
    if (process.platform !== 'win32') {
      assert.equal(statSync(before).mode & 0o777, 0o700);
      for (const file of ['filigranas.db', 'inventory.json']) assert.equal(statSync(join(before, file)).mode & 0o777, 0o600, file);
    }
    assert.doesNotMatch(readFileSync(join(before, 'inventory.json'), 'utf8'), /secreta|privado/);
    assert.notEqual(py([tool, 'snapshot', '--database', db, '--output', before]).status, 0, 'no sobrescribe evidencia previa');

    execFileSync(python, ['-c', 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute("DELETE FROM sessions WHERE id=\'s2\'"); c.execute("UPDATE messages SET body=\'editado\' WHERE id=1"); c.commit()', db]);
    const after = join(dir, 'despues');
    assert.equal(py([tool, 'snapshot', '--database', db, '--output', after]).status, 0);
    const report = py([tool, 'compare', before, after]).stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(report.find(r => r.table === 'sessions'), { table: 'sessions', before: 2, after: 1, missing_identities: 1, changed_or_missing_rows: 1 });
    assert.deepEqual(report.find(r => r.table === 'messages'), { table: 'messages', before: 2, after: 2, missing_identities: 0, changed_or_missing_rows: 1 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('A→B: detecta que falta una fila repetida aunque el total no cambie', () => {
  const dir = tempDir('profile-duplicates');
  const tool = join(scripts, 'profile-snapshot.py');
  try {
    const db = join(dir, 'filigranas.db');
    const before = join(dir, 'antes');
    const after = join(dir, 'despues');
    const seed = py(['-c', `import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE events (body TEXT)")
    db.execute("INSERT INTO events VALUES ('uno'), ('uno'), ('dos')")
`, db]);
    assert.equal(seed.status, 0, seed.stderr);
    const first = py([tool, 'snapshot', '--database', db, '--output', before]);
    assert.equal(first.status, 0, first.stderr);

    const change = py(['-c', `import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("UPDATE events SET body = 'dos' WHERE rowid = 1")
`, db]);
    assert.equal(change.status, 0, change.stderr);
    const second = py([tool, 'snapshot', '--database', db, '--output', after]);
    assert.equal(second.status, 0, second.stderr);

    const report = py([tool, 'compare', before, after]);
    assert.equal(report.status, 0, report.stderr);
    assert.deepEqual(JSON.parse(report.stdout), {
      table: 'events', before: 3, after: 3, missing_identities: 0, changed_or_missing_rows: 1,
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('A→B: un perfil ausente o corrupto falla sin dejar una carpeta de evidencia incompleta', () => {
  const dir = tempDir('profile-error');
  const tool = join(scripts, 'profile-snapshot.py');
  try {
    const corrupt = join(dir, 'corrupto.db');
    writeFileSync(corrupt, Buffer.alloc(8192, 0x5a));
    for (const [name, database] of [['ausente', join(dir, 'no-existe.db')], ['corrupto', corrupt]]) {
      const output = join(dir, `evidencia-${name}`);
      const result = py([tool, 'snapshot', '--database', database, '--output', output]);
      assert.notEqual(result.status, 0, name);
      assert.doesNotMatch(result.stderr, /Traceback/, `${name}: error explícito, no traza`);
      assert.equal(existsSync(output), false, `${name}: sin carpeta parcial que bloquee el reintento`);
    }
    const empty = join(dir, 'vacia');
    mkdirSync(empty);
    const comparison = py([tool, 'compare', empty, empty]);
    assert.notEqual(comparison.status, 0);
    assert.doesNotMatch(comparison.stderr, /Traceback/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
