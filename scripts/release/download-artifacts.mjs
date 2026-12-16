import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { targets, verifyArtifacts } from './verify-artifacts.mjs';
import { rotationInfo, sameRotation, sourceUpdater } from './updater-channels.mjs';

export function validateArtifactRun(run, artifacts, jobs, { recovery = false } = {}) {
  if (run.path !== '.github/workflows/release.yml' || run.head_branch !== 'main' || run.event !== 'workflow_dispatch' || (recovery && (run.status !== 'completed' || !['success', 'failure', 'cancelled'].includes(run.conclusion)))) throw Error('Untrusted release run');
  const selected = artifacts.filter(a => a.name.startsWith('release-'));
  if (selected.length !== 3 || targets.some(t => selected.filter(a => a.name === `release-${t}`).length !== 1)) throw Error('Incomplete or duplicate artifact matrix');
  for (const a of selected) {
    if (a.expired || !/^sha256:[0-9a-f]{64}$/.test(a.digest || '') || a.workflow_run?.id !== run.id || a.workflow_run?.head_sha !== run.head_sha) throw Error('Invalid artifact provenance or digest');
    const target = a.name.slice('release-'.length);
    if (!jobs.some(j => j.conclusion === 'success' && j.name.includes(target) && j.steps.some(s => s.name === 'Verify signature and signed version before publication' && s.conclusion === 'success') && j.steps.some(s => /upload-artifact@/.test(s.name) && s.conclusion === 'success'))) throw Error(`Successful signing job required: ${target}`);
  }
  return selected;
}
export function downloadArtifacts(id, { recovery = false, output = 'release-artifacts' } = {}) {
  if (!/^[1-9][0-9]*$/.test(String(id))) throw Error('Numeric run ID required');
  const repo = process.env.GITHUB_REPOSITORY;
  const gh = (args, opts = {}) => execFileSync('gh', args, { maxBuffer: 256 * 1024 * 1024, ...opts });
  const api = suffix => JSON.parse(gh(['api', `repos/${repo}/${suffix}`]));
  const run = api(`actions/runs/${id}`);
  const artifacts = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/actions/runs/${id}/artifacts?per_page=100`])).flatMap(p => p.artifacts);
  const jobs = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/actions/runs/${id}/jobs?filter=all&per_page=100`])).flatMap(p => p.jobs);
  const selected = validateArtifactRun(run, artifacts, jobs, { recovery });
  if (fs.existsSync(output)) throw Error('Artifact destination must be new');
  fs.mkdirSync(output, { recursive: true });
  let info;
  for (const artifact of selected) {
    const target = artifact.name.slice('release-'.length);
    const zip = gh(['api', `repos/${repo}/actions/artifacts/${artifact.id}/zip`]);
    if (`sha256:${createHash('sha256').update(zip).digest('hex')}` !== artifact.digest) throw Error('Actions ZIP digest mismatch');
    const zipPath = path.join(output, `${target}.zip`);
    fs.writeFileSync(zipPath, zip);
    execFileSync('python3', ['scripts/release/extract-artifact.py', zipPath, output, target]);
    fs.unlinkSync(zipPath);
    const local = JSON.parse(fs.readFileSync(path.join(output, target, 'release-info.json')));
    if (info && JSON.stringify(local) !== JSON.stringify(info)) throw Error('Platform provenance differs');
    info = local;
  }
  const expectedVersion = `0.2.${run.run_number}${info.channel === 'development' ? '-dev.0' : ''}`;
  if (!['development', 'stable'].includes(info.channel) || info.version !== expectedVersion || !/^[0-9a-f]{40}$/.test(info.sha)) throw Error('Artifact version differs from originating run');
  if (info.build_run_id || info.controller_sha) {
    if (info.build_run_id !== String(run.id) || info.controller_sha !== run.head_sha) throw Error('Artifact controller identity differs');
    execFileSync('git', ['merge-base', '--is-ancestor', info.sha, 'origin/main']);
  } else {
    // Legacy dispatches only allowed source revisions preceding their controller.
    execFileSync('git', ['merge-base', '--is-ancestor', info.sha, run.head_sha]);
  }
  const publicKey = process.env.FILIGRANAS_UPDATER_PUBLIC_KEY;
  const updater = sourceUpdater(info.sha);
  if (!sameRotation(info.rotation, rotationInfo(updater))) throw Error('Artifact rotation differs from validated source');
  if (publicKey?.trim() !== updater.pubkey.trim()) throw Error('Verification key differs from configured updater key');
  verifyArtifacts(output, info, publicKey);
  fs.writeFileSync(path.join(output, 'release-info.json'), JSON.stringify(info, null, 2));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `sha=${info.sha}\nchannel=${info.channel}\nversion=${info.version}\nsequence=${run.run_number}\n`);
  return { info, run };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  downloadArtifacts(process.argv[2], { recovery: process.argv.includes('--recovery') });
}
