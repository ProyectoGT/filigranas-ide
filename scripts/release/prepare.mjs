import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { rotationInfo, sourceUpdater } from './updater-channels.mjs';

const channel = process.env.CHANNEL;
// Only canonical decimal run numbers: `1e3`, `0x10` or `014` would forge another version.
const rawSequence = process.env.RELEASE_SEQUENCE || process.env.GITHUB_RUN_NUMBER || '';
const sequence = Number(rawSequence);
if (!['stable', 'development'].includes(channel) || !/^[1-9][0-9]*$/.test(rawSequence) || !Number.isSafeInteger(sequence)) throw Error('Invalid release inputs');
const sha = process.env.RELEASE_SOURCE_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('Invalid source SHA');
const version = `0.2.${sequence}${channel === 'development' ? '-dev.0' : ''}`;
const pkg = JSON.parse(fs.readFileSync('package.json'));
pkg.version = version;
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
const config = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json'));
// The controller may prepare a previous SHA, while builders check out that SHA directly.
const rotation = rotationInfo(process.argv.includes('--source-config') ? sourceUpdater(sha) : config.plugins?.updater);
if (process.env.FILIGRANAS_UPDATER_PUBLIC_KEY && config.plugins?.updater?.pubkey !== process.env.FILIGRANAS_UPDATER_PUBLIC_KEY.trim()) {
  throw Error('The configured updater public key differs from the release verification key');
}
config.version = version;
config.bundle.createUpdaterArtifacts = true;
fs.writeFileSync('src-tauri/tauri.conf.json', JSON.stringify(config, null, 2) + '\n');
for (const file of ['src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']) {
  // El checkout de Windows usa CRLF: sin \r? la versión no cambiaba y la firma
  // (versión del canal) no coincidía con la del paquete Rust.
  const text = fs.readFileSync(file, 'utf8');
  const updated = text.replace(/(name = "filigranas"\r?\nversion = ")[^"]+/, `$1${version}`);
  if (!updated.includes(`version = "${version}"`)) throw Error(`Version not updated in ${file}`);
  fs.writeFileSync(file, updated);
}
fs.writeFileSync('release-info.json', JSON.stringify({ version, channel, sha, ...(rotation ? { rotation } : {}), ...(process.env.GITHUB_RUN_ID ? { build_run_id: process.env.GITHUB_RUN_ID, controller_sha: process.env.GITHUB_SHA } : {}) }, null, 2));
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nsha=${sha}\n`);
