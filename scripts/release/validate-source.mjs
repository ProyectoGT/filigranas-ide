import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { verifyPublishedRelease } from './verify-public-release.mjs';

export class PendingCIError extends Error {}

export function validateSource({ channel, candidate, revision, ref, api, asset, git }) {
  if (ref !== 'refs/heads/main') throw Error('Dispatch from main only');
  if (!['stable', 'development'].includes(channel)) throw Error('Invalid channel');
  if (api('').visibility !== 'public') throw Error('Public repository required');
  let sha = revision;
  if (channel === 'stable') {
    if (!/^v0\.2\.[0-9]+-dev\.0$/.test(candidate || '')) throw Error('Development candidate required');
    const release = api(`releases/tags/${candidate}`);
    if (release.draft || !release.prerelease) throw Error('Candidate must be published development');
    const provenance = release.assets.find(a => a.name === 'release-info.json');
    if (!provenance) throw Error('Candidate provenance missing');
    const info = asset(provenance.id);
    if (info.channel !== 'development' || `v${info.version}` !== candidate || !/^[0-9a-f]{40}$/.test(info.sha)) throw Error('Candidate provenance mismatch');
    sha = git(['rev-parse', `${candidate}^{commit}`]);
    if (sha !== info.sha) throw Error('Candidate tag moved');
  } else if (candidate) throw Error('Candidate only applies to stable');
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw Error('Full commit SHA required');
  git(['merge-base', '--is-ancestor', sha, 'origin/main']);
  const runs = api(`actions/workflows/ci.yml/runs?head_sha=${sha}&branch=main&per_page=100`).workflow_runs;
  const ci = runs.find(r => r.head_sha === sha && r.head_branch === 'main' && ['push', 'workflow_dispatch'].includes(r.event) && r.conclusion === 'success');
  if (!ci) {
    if (runs.some(r => r.head_sha === sha && r.head_branch === 'main' && ['push', 'workflow_dispatch'].includes(r.event) && ['queued', 'in_progress', 'requested', 'waiting', 'pending'].includes(r.status))) throw new PendingCIError('Waiting for CI on the selected main SHA');
    throw Error('Successful CI on this exact main SHA required; run CI first');
  }
  return { channel, sha, ci: ci.id };
}

// Fix one source snapshot; subsequent merges belong to the next requested candidate.
export async function waitForCI(validate, { attempts = 40, pause = () => new Promise(resolve => setTimeout(resolve, 30000)) } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { return validate(); }
    catch (error) {
      if (!(error instanceof PendingCIError) || attempt === attempts) throw error;
      console.log(`${error.message} (${attempt}/${attempts})`);
      await pause();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  const route = suffix => ['repos', process.env.GITHUB_REPOSITORY, suffix].filter(Boolean).join('/');
  const options = {
    channel: process.env.CHANNEL, candidate: process.env.CANDIDATE,
    revision: process.env.REVISION || run('git', ['rev-parse', 'origin/main']), ref: process.env.GITHUB_REF,
    api: suffix => JSON.parse(run('gh', ['api', route(suffix)])),
    asset: id => JSON.parse(run('gh', ['api', '-H', 'Accept: application/octet-stream', route(`releases/assets/${id}`)])),
    git: args => run('git', args),
  };
  const result = await waitForCI(() => validateSource(options));
  if (result.channel === 'stable') {
    const verified = verifyPublishedRelease(process.env.CANDIDATE);
    if (verified.sha !== result.sha) throw Error('Verified candidate source differs');
  }
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `channel=${result.channel}\nsha=${result.sha}\n`);
  console.log(`Validated ${result.sha} with CI ${result.ci} for ${result.channel}`);
}
