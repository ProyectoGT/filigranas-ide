import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const info = JSON.parse(fs.readFileSync('release-info.json'));
const root = process.argv[2];
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
// Las URL siguen en BilalGates (GitHub redirige a ProyectoGT): las versiones
// instaladas antes del traslado solo aceptan ese origen. Pasar a ProyectoGT
// cuando todas las instaladas acepten los dos (TRUSTED_ORIGINS en
// src-tauri/src/updates.rs).
const platforms = {};
const files = walk(root).filter(p => !p.endsWith('release-info.json'));
const expected = [
  'aarch64-apple-darwin-Filigranas.app.tar.gz',
  'aarch64-apple-darwin-Filigranas.app.tar.gz.sig',
  `aarch64-apple-darwin-Filigranas_${info.version}_aarch64.dmg`,
  'x86_64-apple-darwin-Filigranas.app.tar.gz',
  'x86_64-apple-darwin-Filigranas.app.tar.gz.sig',
  `x86_64-apple-darwin-Filigranas_${info.version}_x64.dmg`,
  `x86_64-pc-windows-msvc-Filigranas_${info.version}_x64-setup.exe`,
  `x86_64-pc-windows-msvc-Filigranas_${info.version}_x64-setup.exe.sig`,
].sort();
if (JSON.stringify(files.map(p => path.basename(p)).sort()) !== JSON.stringify(expected)) throw Error('Incorrect installer matrix, version or duplicate assets');
for (const file of files) if (!fs.statSync(file).size) throw Error('Empty asset');
for (const file of walk(root).filter(p => p.endsWith('.sig'))) {
  const artifact = file.slice(0, -4);
  if (!fs.existsSync(artifact)) throw Error('Missing signed artifact');
  const platform = file.includes('aarch64-apple-darwin') ? 'darwin-aarch64' : file.includes('x86_64-apple-darwin') ? 'darwin-x86_64' : file.includes('x86_64-pc-windows-msvc') ? 'windows-x86_64' : null;
  if (!platform || platforms[platform]) throw Error('Unknown or duplicate platform');
  platforms[platform] = { signature: fs.readFileSync(file, 'utf8').trim(), url: `https://github.com/BilalGates/filigranas-ide/releases/download/v${info.version}/${path.basename(artifact)}` };
}
if (Object.keys(platforms).length !== 3) throw Error('Incomplete release');
fs.writeFileSync('latest.json', JSON.stringify({ version: info.version, notes: fs.readFileSync('release-notes.md', 'utf8'), pub_date: process.env.RELEASE_DATE || execFileSync('git', ['show', '-s', '--format=%cI', info.sha], { encoding: 'utf8' }).trim(), platforms }, null, 2));

const checksumFiles = [...files, 'latest.json', 'release-info.json'];
fs.writeFileSync('SHASUMS256.txt', checksumFiles.map(file => `${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}  ${path.basename(file)}`).sort().join('\n') + '\n');
