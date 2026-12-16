import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { assertSourceTag } from './verify-upload.mjs';
import { checkChannel } from './channel-guard.mjs';
import { publicationTags, sameRotation } from './updater-channels.mjs';

export const digest = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
export function uniqueRelease(releases, tag) {
  const matches = releases.filter(r => r.tag_name === tag);
  if (matches.length > 1) throw Error(`Duplicate releases: ${tag}`);
  return matches[0];
}
// Caller holds the publication lock. Existing versioned bytes are never replaced.
// The packaged provenance and manifest must name exactly the validated source.
export function assertPackagedProvenance(info, files) {
  const read = name => {
    const file = files.find(f => f.name === name);
    try { return JSON.parse(file.bytes); } catch { throw Error(`Unreadable packaged ${name === 'latest.json' ? 'manifest' : 'provenance'}`); }
  };
  const packaged = read('release-info.json');
  if (packaged.version !== info.version || packaged.sha !== info.sha || packaged.channel !== info.channel || !sameRotation(packaged.rotation, info.rotation)) throw Error('Packaged provenance differs from validated source');
  if (read('latest.json').version !== info.version) throw Error('Packaged manifest version differs from validated source');
}
export function publishRelease({ info, files, notes, remote }) {
  const tag = `v${info.version}`;
  assertPackagedProvenance(info, files);
  remote.guard();
  let release = uniqueRelease(remote.releases(), tag);
  let ref = remote.tag(tag);
  if (!ref) { remote.reserve(tag, info.sha); ref = remote.tag(tag); }
  assertSourceTag(ref, info.sha);
  if (!release) release = remote.create(tag, info.sha, notes, true);
  if (release.prerelease !== (info.channel === 'development') && !release.draft) throw Error('Published release channel mismatch');
  const expected = new Map(files.map(f => [f.name, f]));
  if (expected.size !== files.length || !expected.has('latest.json')) throw Error('Duplicate local asset or missing manifest');
  for (const asset of release.assets) {
    const file = expected.get(asset.name);
    if (!file) throw Error(`Unexpected remote asset: ${asset.name}`);
    // GitHub leaves an empty starter after certain interrupted uploads. Only that
    // unpublished, zero-byte object may be removed; signed bytes are immutable.
    if (asset.state === 'starter' && !asset.size && release.draft) { remote.removeIncomplete(asset.id); continue; }
    if (asset.state !== 'uploaded' || asset.digest !== digest(file.bytes) || asset.size !== file.bytes.length) throw Error(`Existing asset differs: ${asset.name}`);
  }
  for (const file of files) {
    if (!release.assets.some(a => a.name === file.name && a.state === 'uploaded')) {
      if (!release.draft) throw Error(`Published release incomplete: ${file.name}`);
      remote.upload(release.id, tag, file);
    }
  }
  release = uniqueRelease(remote.releases(), tag);
  assertSourceTag(remote.tag(tag), info.sha);
  if (release.assets.length !== files.length || files.some(f => !release.assets.some(a => a.name === f.name && a.state === 'uploaded' && a.digest === digest(f.bytes) && a.size === f.bytes.length))) throw Error('Uploaded release integrity failed');
  remote.guard();
  if (release.draft) remote.publish(release.id, info.channel);
  for (const file of files) if (digest(remote.download(tag, file.name)) !== digest(file.bytes)) throw Error(`Public download integrity failed: ${file.name}`);
  remote.guard();
  const manifest = expected.get('latest.json');
  for (const tag of publicationTags(info)) {
    let channel = uniqueRelease(remote.releases(), tag);
    if (!channel) channel = remote.create(tag, info.sha, 'Manifiesto de actualizaciones de Filigranas.', false);
    if (channel.draft || !channel.prerelease || channel.assets.length > 1 || channel.assets.some(a => a.name !== 'latest.json')) throw Error('Invalid channel release');
    if (channel.assets[0]?.digest !== digest(manifest.bytes)) remote.pointer(tag, manifest);
    if (digest(remote.download(tag, 'latest.json')) !== digest(manifest.bytes)) throw Error('Public channel download differs');
  }
  return { tag, sha: info.sha, channel: info.channel, assets: files.length };
}
// Presentation stays separate from tags, signed packages and updater URLs.
export function releasePresentation(info, pointer = false) {
  const channel = info.channel === 'development' ? 'Development' : 'Stable';
  return pointer ? {
    name: `Actualizador · ${channel} (no es un instalador)`,
    intro: '> **Uso interno del actualizador.** Esta release contiene únicamente el manifiesto del canal. Para instalar Filigranas, descarga un `.dmg` o `x64-setup.exe` desde una [release versionada](https://github.com/ProyectoGT/filigranas-ide/releases).',
  } : {
    name: `Filigranas ${info.version} · ${channel}`,
    intro: (info.channel === 'development' ? '> **Versión de prueba · Development.** No es una versión estable. ' : '> **Versión estable · Stable.** ') +
      'Descarga el `.dmg` de tu arquitectura (macOS) o `x64-setup.exe` (Windows x64) en Assets. Los archivos `.sig`, `.tar.gz` y JSON son recursos técnicos.',
  };
}
export function githubRemote(info) {
  const repo = process.env.GITHUB_REPOSITORY;
  const gh = (args, options = {}) => execFileSync('gh', args, { maxBuffer: 256 * 1024 * 1024, ...options });
  const api = (suffix, body) => JSON.parse(gh(['api', ...(body ? ['--method', 'POST', '--input', '-'] : []), ['repos', repo, suffix].filter(Boolean).join('/')], body ? { input: JSON.stringify(body) } : {}));
  const releases = () => JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`])).flat();
  const jsonAsset = id => JSON.parse(gh(['api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${id}`]));
  return {
    api, releases,
    guard: () => checkChannel(info, { releases: releases(), asset: jsonAsset, ancestor: (a, b) => execFileSync('git', ['merge-base', '--is-ancestor', a, b]) }),
    tag: tag => api(`git/matching-refs/tags/${tag}`).find(r => r.ref === `refs/tags/${tag}`),
    reserve: (tag, sha) => api('git/refs', { ref: `refs/tags/${tag}`, sha }),
    create: (tag, sha, notes, draft) => api('releases', { tag_name: tag, target_commitish: sha, name: releasePresentation(info, !draft).name, body: `${releasePresentation(info, !draft).intro}\n\n---\n\n${notes}`, draft, prerelease: info.channel === 'development' || !draft, make_latest: 'false' }),
    removeIncomplete: id => gh(['api', '--method', 'DELETE', `repos/${repo}/releases/assets/${id}`]),
    upload: (id, tag, file) => gh(['release', 'upload', tag, file.path, '--repo', repo]),
    publish: (id, channel) => gh(['api', '--method', 'PATCH', `repos/${repo}/releases/${id}`, '--input', '-'], { input: JSON.stringify({ draft: false, prerelease: channel === 'development', make_latest: channel === 'stable' ? 'true' : 'false' }) }),
    pointer: (tag, file) => gh(['release', 'upload', tag, file.path, '--repo', repo, '--clobber']),
    download: (tag, name) => execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '3', '--retry-all-errors', '--max-time', '120', `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`], { maxBuffer: 256 * 1024 * 1024 }),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const info = JSON.parse(fs.readFileSync('release-info.json'));
  if (info.version !== process.env.VERSION || info.sha !== process.env.SOURCE_SHA || info.channel !== process.env.CHANNEL) throw Error('Publication inputs differ from verified artifacts');
  const remote = githubRemote(info);
  if (remote.api('').visibility !== 'public') throw Error('Public repository required');
  const existing = uniqueRelease(remote.releases(), `v${info.version}`);
  const notes = existing?.body ?? remote.api('releases/generate-notes', { tag_name: `v${info.version}`, target_commitish: info.sha }).body + `\n\nCommit ${info.sha} · canal ${info.channel}\n`;
  fs.writeFileSync('release-notes.md', notes);
  execFileSync(process.execPath, ['scripts/release/manifest.mjs', 'release-artifacts'], { stdio: 'inherit' });
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const paths = [...walk('release-artifacts').filter(p => !p.endsWith('release-info.json')), 'latest.json', 'release-info.json', 'SHASUMS256.txt'];
  // Reuse a previous manifest's timestamp/notes while checking all signed URLs.
  const oldManifest = existing?.assets.find(a => a.name === 'latest.json');
  if (oldManifest) {
    const bytes = execFileSync('gh', ['api', '-H', 'Accept: application/octet-stream', `repos/${process.env.GITHUB_REPOSITORY}/releases/assets/${oldManifest.id}`]);
    const previous = JSON.parse(bytes);
    const generated = JSON.parse(fs.readFileSync('latest.json'));
    if (previous.version !== generated.version || JSON.stringify(previous.platforms) !== JSON.stringify(generated.platforms)) throw Error('Existing manifest differs from verified packages');
    fs.writeFileSync('latest.json', bytes);
    fs.writeFileSync('SHASUMS256.txt', paths.filter(p => p !== 'SHASUMS256.txt').map(p => `${digest(fs.readFileSync(p)).slice(7)}  ${path.basename(p)}`).sort().join('\n') + '\n');
  }
  if (process.argv.includes('--verify-only')) {
    for (const method of ['reserve', 'create', 'removeIncomplete', 'upload', 'publish', 'pointer']) remote[method] = () => { throw Error(`Verification requires a write: ${method}`); };
  }
  const result = publishRelease({ info, notes, files: paths.map(p => ({ name: path.basename(p), path: p, bytes: fs.readFileSync(p) })), remote });
  const summary = `Verified publication: ${JSON.stringify(result)}\n`;
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}
