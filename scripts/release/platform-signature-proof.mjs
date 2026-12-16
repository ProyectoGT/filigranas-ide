import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { targets, verifyArtifacts } from './verify-artifacts.mjs';
import { verifyPlatformFile } from './verify-platform-signatures.mjs';

export const platformProofName = target => target + '-platform-signatures.json';

function platformAssets(info, target) {
  if (!targets.includes(target) || !/^0\.2\.[1-9][0-9]*$/.test(info.version)
      || info.channel !== 'stable' || !/^[1-9][0-9]*$/.test(info.build_run_id ?? '')
      || !/^[a-f0-9]{40}$/.test(info.controller_sha ?? '')) {
    throw Error('Stable platform proof requires release provenance');
  }
  const windows = target.endsWith('msvc');
  const arch = target.startsWith('aarch64') ? 'aarch64' : 'x64';
  const base = target + '-Filigranas_' + info.version + '_' + arch;
  return windows ? [base + '-setup.exe'] : [base + '.dmg', target + '-Filigranas.app.tar.gz'];
}

function proofFor(root, info, target) {
  const files = platformAssets(info, target).map(name => {
    const bytes = fs.readFileSync(join(root, target, name));
    return { name, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  return { target, version: info.version, run: info.build_run_id, controller: info.controller_sha, files };
}

export function checkPlatformProof(root, info, target) {
  const path = join(root, target, platformProofName(target));
  const recorded = JSON.parse(fs.readFileSync(path, 'utf8'));
  const current = proofFor(root, info, target);
  if (recorded.target !== current.target || recorded.version !== current.version
      || recorded.run !== current.run || recorded.controller !== current.controller
      || !Array.isArray(recorded.files) || recorded.files.length !== current.files.length
      || current.files.some((file, i) => file.name !== recorded.files[i]?.name || file.sha256 !== recorded.files[i]?.sha256)) {
    throw Error('Platform signature proof differs from the release bytes: ' + target);
  }
  return path;
}

export function verifyStablePlatform(root, info, target, nativeBinary) {
  const assets = platformAssets(info, target);
  const windows = target.endsWith('msvc');
  if (process.platform !== (windows ? 'win32' : 'darwin')) throw Error('Platform signature check requires its native runner');

  verifyPlatformFile(join(root, target, assets[0]));
  if (windows) {
    if (!nativeBinary) throw Error('Windows executable path required');
    verifyPlatformFile(nativeBinary);
  } else {
    // The Tauri signature for this archive was checked before the native gate.
    const archive = join(root, target, assets[1]);
    const directory = fs.mkdtempSync(join(tmpdir(), 'filigranas-signed-app-'));
    const options = { timeout: 60_000 };
    try {
      execFileSync('tar', ['-xzf', archive, '-C', directory], options);
      verifyPlatformFile(join(directory, 'Filigranas.app'));
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
  const proof = proofFor(root, info, target);
  fs.writeFileSync(join(root, target, platformProofName(target)), JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' });
  console.log('Verified stable platform assets: ' + proof.files.map(file => file.name).join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2];
  const info = JSON.parse(fs.readFileSync('release-info.json', 'utf8'));
  const target = process.env.TARGET;
  if (process.argv.includes('--check')) {
    console.log('Checked platform proof: ' + checkPlatformProof(root, info, target));
  } else {
    platformAssets(info, target);
    verifyArtifacts(root, info, process.env.FILIGRANAS_UPDATER_PUBLIC_KEY, [target]);
    verifyStablePlatform(root, info, target, process.env.RELEASE_NATIVE_BINARY);
  }
}
