import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
export function assertSourceTag(tag, sha) {
  if (tag?.object?.type !== 'commit' || tag.object.sha !== sha) throw Error('Release tag does not point to the validated source');
}

export function readDraftRelease(api, tag) {
  // El endpoint releases/tags solo resuelve releases publicadas. El listado
  // autenticado incluye borradores; recorre todas las páginas y exige identidad única.
  const matches = api('releases?per_page=100', true).flat().filter(r => r.tag_name === tag);
  if (matches.length !== 1 || !matches[0].draft) throw Error(`Expected one unpublished draft for ${tag}`);
  return matches[0];
}

export function assertUploadedAssets(release, checksums) {
  if (!release.draft) throw Error('Expected unpublished draft');
  if (release.assets.length !== checksums.length) throw Error('Unexpected published asset count');
  for (const [hash, name] of checksums) {
    const asset = release.assets.find(a => a.name === name);
    if (!asset || asset.state !== 'uploaded' || asset.digest !== `sha256:${hash}`) throw Error(`Remote asset integrity failed: ${name}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = (route, paginate = false) => JSON.parse(execFileSync('gh', ['api', ...(paginate ? ['--paginate', '--slurp'] : []), `repos/${process.env.GITHUB_REPOSITORY}/${route}`], { encoding: 'utf8' }));
  const info = JSON.parse(fs.readFileSync('release-info.json'));
  const release = readDraftRelease(api, `v${info.version}`);
  const checksums = fs.readFileSync('SHASUMS256.txt', 'utf8').trim().split('\n').map(line => line.split('  '));
  checksums.push([createHash('sha256').update(fs.readFileSync('SHASUMS256.txt')).digest('hex'), 'SHASUMS256.txt']);
  assertSourceTag(api(`git/ref/tags/v${info.version}`), info.sha);
  assertUploadedAssets(release, checksums);
  console.log(`Verified ${checksums.length} uploaded assets before publication`);
}
