// Manual recovery only: node scripts/release/recover-run.mjs RUN_ID [--apply]
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Returns the macOS jobs whose failure was a confirmed runner allocation problem.
export function assessRecovery({ run, jobs, releases, annotations }) {
  if (!['.github/workflows/ci.yml', '.github/workflows/release.yml'].includes(run.path)) throw Error('Unsupported workflow');
  if (run.status !== 'completed' || run.run_attempt >= 3) throw Error('Completed run and at most two recovery attempts required');
  if (run.head_branch !== 'main' && run.event !== 'pull_request') throw Error('Unsupported source');
  if (jobs.some(j => /publish/i.test(j.name) && (j.steps.length || j.conclusion && j.conclusion !== 'skipped'))) throw Error('Publication may have started; manual inspection required');
  if (releases.some(r => r.draft)) throw Error('Draft publication exists; inspect before recovery');
  const recoverable = [];
  for (const job of jobs) {
    if (!job.labels.some(l => /^macos-/.test(l)) || job.runner_name || !['failure', 'cancelled', 'timed_out'].includes(job.conclusion)) continue;
    const checkId = job.check_run_url.split('/').pop();
    if (annotations(checkId).some(a => /job was not acquired by Runner|capacity constraints|runner.*unavailable/i.test(a.message))) recoverable.push(job);
  }
  if (!recoverable.length) throw Error('No confirmed macOS allocation failure; never retry code/security failures automatically');
  return recoverable;
}

// A retry is only valid while the run still describes the current source.
export function assertRecoveryCurrent({ run, workflowSource, pr, branchSha }) {
  if (run.path.endsWith('release.yml') && !workflowSource.includes('channel-guard.mjs')) throw Error('Legacy publication workflow: do not recover; use the new manual release flow');
  if (run.event === 'pull_request') {
    if (!run.pull_requests?.[0]?.number) throw Error('PR provenance missing');
    if (pr?.state !== 'open' || pr.head.sha !== run.head_sha) throw Error('Obsolete PR revision');
  } else if (branchSha !== run.head_sha) throw Error('Obsolete workflow revision; validate current main instead');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const id = process.argv[2];
  if (!/^\d+$/.test(id || '')) throw Error('Run ID required');
  const repo = process.env.GITHUB_REPOSITORY || 'ProyectoGT/filigranas-ide';
  const api = route => JSON.parse(execFileSync('gh', ['api', `repos/${repo}/${route}`], { encoding: 'utf8', timeout: 60000 }));
  const run = api(`actions/runs/${id}`);
  const recoverable = assessRecovery({
    run,
    jobs: api(`actions/runs/${id}/jobs?per_page=100`).jobs,
    releases: JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`], { encoding: 'utf8' })).flat(),
    annotations: checkId => api(`check-runs/${checkId}/annotations?per_page=100`),
  });
  for (const job of recoverable) console.log(`Recovery candidate ${job.id}: ${job.name} (attempt ${run.run_attempt}/3)`);
  if (process.argv.includes('--apply')) {
    const workflowSource = run.path.endsWith('release.yml') ? Buffer.from(api(`contents/${run.path}?ref=${run.head_sha}`).content, 'base64').toString() : '';
    const number = run.pull_requests?.[0]?.number;
    assertRecoveryCurrent({
      run, workflowSource,
      pr: run.event === 'pull_request' && number ? api(`pulls/${number}`) : undefined,
      branchSha: run.event === 'pull_request' ? undefined : api(`branches/${encodeURIComponent(run.head_branch)}`).commit.sha,
    });
    // One job per invocation; dependent jobs retain the original environment approvals.
    execFileSync('gh', ['run', 'rerun', id, '--repo', repo, '--job', String(recoverable[0].id)], { stdio: 'inherit' });
  } else console.log('Dry run. Check current SHA, queue and GitHub Status; --apply requests one retry.');
}
