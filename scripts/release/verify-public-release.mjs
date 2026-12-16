import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest } from './publish.mjs';
import { rotationInfo, sameRotation, sourceUpdater } from './updater-channels.mjs';
import { assertSourceTag } from './verify-upload.mjs';
import { verifyPackage } from './verify-artifacts.mjs';

export function validateReleaseBytes(info, manifest, files, key) {
  const expected = [
    'aarch64-apple-darwin-Filigranas.app.tar.gz', 'aarch64-apple-darwin-Filigranas.app.tar.gz.sig',
    `aarch64-apple-darwin-Filigranas_${info.version}_aarch64.dmg`,
    'x86_64-apple-darwin-Filigranas.app.tar.gz', 'x86_64-apple-darwin-Filigranas.app.tar.gz.sig',
    `x86_64-apple-darwin-Filigranas_${info.version}_x64.dmg`,
    `x86_64-pc-windows-msvc-Filigranas_${info.version}_x64-setup.exe`,
    `x86_64-pc-windows-msvc-Filigranas_${info.version}_x64-setup.exe.sig`,
    'latest.json', 'release-info.json', 'SHASUMS256.txt',
  ];
  if (JSON.stringify([...files.keys()].sort()) !== JSON.stringify(expected.sort())) throw Error('Public asset matrix differs');
  if (manifest.version !== info.version || !Number.isFinite(Date.parse(manifest.pub_date))) throw Error('Manifest version/date mismatch');
  const rows = files.get('SHASUMS256.txt').toString().trim().split('\n').map(l => l.split('  '));
  if (rows.length !== 10 || new Set(rows.map(r => r[1])).size !== 10) throw Error('Checksum matrix differs');
  for (const [hash, name] of rows) if (!files.has(name) || name === 'SHASUMS256.txt' || digest(files.get(name)) !== `sha256:${hash}`) throw Error(`Checksum differs: ${name}`);
  const platforms = { 'darwin-aarch64': 'aarch64-apple-darwin-Filigranas.app.tar.gz', 'darwin-x86_64': 'x86_64-apple-darwin-Filigranas.app.tar.gz', 'windows-x86_64': `x86_64-pc-windows-msvc-Filigranas_${info.version}_x64-setup.exe` };
  if (JSON.stringify(Object.keys(manifest.platforms).sort()) !== JSON.stringify(Object.keys(platforms).sort())) throw Error('Manifest platform matrix differs');
  for (const [platform, name] of Object.entries(platforms)) {
    const entry = manifest.platforms[platform];
    const allowed = [`https://github.com/ProyectoGT/filigranas-ide/releases/download/v${info.version}/${name}`];
    if (!allowed.includes(entry.url) || entry.signature !== files.get(name + '.sig').toString().trim()) throw Error('Updater URL/signature mismatch');
    verifyPackage(files.get(name), entry.signature, key, info.version);
  }
}
export function verifyPlatformSignatures(files, { platform = process.platform, run = execFileSync } = {}) {
  if (platform !== 'win32' && platform !== 'darwin') throw Error('Platform signature verification requires Windows or macOS');
  const windows = platform === 'win32';
  const suffix = windows ? '-setup.exe' : '.dmg';
  const installers = [...files].filter(([name]) => name.endsWith(suffix));
  if (installers.length !== (windows ? 1 : 2)) throw Error('Platform installer matrix differs');

  const directory = fs.mkdtempSync(join(tmpdir(), 'filigranas-platform-signature-'));
  const options = { encoding: 'utf8', timeout: 60_000, windowsHide: true };
  try {
    for (const [index, [name, bytes]] of installers.entries()) {
      const path = join(directory, `installer-${index}.${windows ? 'exe' : 'dmg'}`);
      try {
        fs.writeFileSync(path, bytes);
        if (windows) {
          // Windows PowerShell must load its own modules, even when Node came from PowerShell 7.
          const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
          env.FILIGRANAS_SIGNATURE_FILE = path;
          const command = [
            "$ErrorActionPreference = 'Stop'",
            '$signature = Get-AuthenticodeSignature -LiteralPath $env:FILIGRANAS_SIGNATURE_FILE -ErrorAction Stop',
            "[Console]::WriteLine(('{0}:{1}' -f $signature.Status, $signature.SignatureType))",
          ].join('; ');
          const status = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { ...options, env }).trim();
          if (status !== 'Valid:Authenticode') throw Error(`Invalid Authenticode signature for ${name}: ${status}`);
        } else {
          run('codesign', ['--verify', '--strict', path], options);
          run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', path], options);
          run('xcrun', ['stapler', 'validate', path], options);
        }
      } catch (error) {
        throw Error(`Platform signature check failed for ${name}: ${error.message}`, { cause: error });
      } finally {
        fs.rmSync(path, { force: true });
      }
    }
  } finally {
    fs.rmdirSync(directory);
  }
  return installers.map(([name]) => name);
}

export function verifyPublishedRelease(tag, { platformSignatures = false } = {}) {
  if (!/^v0\.2\.[1-9][0-9]*(-dev\.0)?$/.test(tag || '')) throw Error('Canonical release tag required');
  const repo = process.env.GITHUB_REPOSITORY || 'ProyectoGT/filigranas-ide';
  const api = suffix => JSON.parse(execFileSync('gh', ['api', `repos/${repo}/${suffix}`]));
  const release = api(`releases/tags/${tag}`);
  if (release.draft || release.prerelease !== tag.endsWith('-dev.0')) throw Error('Public release channel mismatch');
  const files = new Map();
  for (const asset of release.assets) {
    if (files.has(asset.name) || !/^[A-Za-z0-9_.-]+$/.test(asset.name)) throw Error('Duplicate or unsafe public asset');
    const bytes = execFileSync('curl', ['--fail', '--silent', '--show-error', '--proto', '=https', '--proto-redir', '=https', '--location', '--retry', '3', '--retry-all-errors', '--max-time', '120', `https://github.com/${repo}/releases/download/${tag}/${asset.name}`], { maxBuffer: 256 * 1024 * 1024 });
    if (asset.digest !== digest(bytes) || asset.size !== bytes.length) throw Error('Public download digest differs');
    files.set(asset.name, bytes);
  }
  const info = JSON.parse(files.get('release-info.json'));
  if (`v${info.version}` !== tag || info.channel !== (release.prerelease ? 'development' : 'stable') || !/^[0-9a-f]{40}$/.test(info.sha)) throw Error('Public provenance differs');
  assertSourceTag(api(`git/ref/tags/${tag}`), info.sha);
  const updater = sourceUpdater(info.sha);
  if (!sameRotation(info.rotation, rotationInfo(updater))) throw Error('Public rotation differs from validated source');
  validateReleaseBytes(info, JSON.parse(files.get('latest.json')), files, updater.pubkey);
  console.log(`Verified public downloads, checksums, updater signatures and three platforms: ${tag} ${info.sha}`);
  if (platformSignatures) {
    for (const name of verifyPlatformSignatures(files)) console.log(`Verified platform signature: ${name}`);
  }
  return info;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyPublishedRelease(process.argv[2], { platformSignatures: process.argv.slice(3).includes('--platform-signatures') });
}
