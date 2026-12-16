// Windows H5: build three isolated NSIS packages with two ephemeral updater keys.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyPackage } from '../release/verify-artifacts.mjs';

assert.equal(process.platform, 'win32');
const repo = resolve('.');
const cli = join(repo, 'node_modules/@tauri-apps/cli/tauri.js');
const root = await mkdtemp(join(tmpdir(), 'filigranas-h5-rotacion-'));
const identifier = 'com.filigranas.ide.h5updater';
const port = 'http://127.0.0.1:14584';
const productName = 'Filigranas H5 actualizador';
const profile = 'h5-updater-profile';
const versions = [
  { version: '0.2.901', generation: 1, key: 0 },
  { version: '0.2.902', generation: 2, key: 0, bridge: true },
  { version: '0.2.903', generation: 2, key: 1 },
];
const keys = Array.from({ length: 2 }, () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const id = randomBytes(8);
  const bytes = Buffer.concat([Buffer.from('Ed'), id, publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)]);
  const publicEnvelope = Buffer.from('untrusted comment: H5 test key\n' + bytes.toString('base64') + '\n').toString('base64');
  return { id, privateKey, publicEnvelope };
});
function updaterSignature(content, key, version) {
  const comment = 'timestamp:0\tfile:installer.exe\tversion:' + version;
  const signature = sign(null, createHash('blake2b512').update(content).digest(), key.privateKey);
  const record = Buffer.concat([Buffer.from('ED'), key.id, signature]).toString('base64');
  const authenticatedComment = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key.privateKey);
  return Buffer.from([
    'untrusted comment: Filigranas H5 test signature',
    record, 'trusted comment: ' + comment, authenticatedComment.toString('base64'), '',
  ].join('\n')).toString('base64');
}
console.log('Artefactos H5: ' + root);
const packages = [];
const cargoTarget = join(repo, 'src-tauri/target');
for (const stage of versions) {
  const key = keys[stage.key];
  const config = {
    identifier, productName, version: stage.version,
    build: { devUrl: port + '/__h5_updater', beforeDevCommand: null },
    app: {
      appDirectoriesOverride: profile,
      windows: [{ label: 'main', title: productName, visible: false, width: 1440, height: 900 }],
    },
    bundle: { createUpdaterArtifacts: false, windows: { webviewInstallMode: { type: 'skip' } } },
    plugins: {
      updater: {
        pubkey: key.publicEnvelope,
        channelGeneration: stage.generation,
        channelBridge: Boolean(stage.bridge),
        rotationPubkeys: stage.bridge ? [keys[1].publicEnvelope] : [],
        requireSignedVersion: true,
        dangerousInsecureTransportProtocol: true,
        windows: { installMode: 'quiet' },
      },
    },
  };
  const working = join(root, stage.version);
  const target = join(working, 'target');
  await mkdir(join(target, 'debug'), { recursive: true });
  const overlay = join(working, 'tauri-h5.json');
  await writeFile(overlay, JSON.stringify(config, null, 2));
  execFileSync('cargo', [
    '+1.100.0', 'build', '--locked', '--offline', '--manifest-path', 'src-tauri/Cargo.toml',
    '--bin', 'filigranas', '--features', 'h5-updater',
  ], {
    cwd: repo, stdio: 'inherit',
    env: { ...process.env, CARGO_TARGET_DIR: cargoTarget, CARGO_PROFILE_DEV_DEBUG: '0', TAURI_CONFIG: JSON.stringify(config) },
  });
  const assembly = join(cargoTarget, 'debug/filigranas.exe');
  const native = await readFile(assembly);
  for (const mark of [identifier, profile, port + '/__h5_updater', port + '/h5-updater', key.publicEnvelope]) {
    assert.ok(native.includes(mark), 'Falta el marcador del binario de ensayo: ' + mark);
  }
  await copyFile(assembly, join(target, 'debug/filigranas.exe'));
  execFileSync(process.execPath, [cli, 'bundle', '--debug', '--bundles', 'nsis', '--config', overlay, '--ci'], {
    cwd: repo, stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: target },
  });
  const output = join(target, 'debug/bundle/nsis');
  const installers = (await readdir(output)).filter(name => name.endsWith('-setup.exe'));
  assert.equal(installers.length, 1, 'Un instalador NSIS por versión');
  const installer = join(output, installers[0]);
  const content = await readFile(installer);
  const signature = updaterSignature(content, key, stage.version);
  verifyPackage(content, signature, key.publicEnvelope, stage.version);
  assert.throws(() => verifyPackage(content, signature, keys[1 - stage.key].publicEnvelope, stage.version));
  packages.push({
    version: stage.version, generation: stage.generation, bridge: Boolean(stage.bridge),
    publicKey: key.publicEnvelope, installer, signature,
    sha256: createHash('sha256').update(content).digest('hex'),
  });
  await writeFile(join(root, 'packages.json'), JSON.stringify({ identifier, productName, profile, packages }, null, 2) + '\n');
}
console.log('Manifest H5: ' + join(root, 'packages.json'));
