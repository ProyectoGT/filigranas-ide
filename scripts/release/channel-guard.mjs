import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function assertAdvance(next, current) {
  const parse = info => {
    const m = /^0\.2\.(\d+)(-dev\.0)?$/.exec(info.version || '');
    if (!m || !/^[0-9a-f]{40}$/.test(info.sha || '') || !['development', 'stable'].includes(info.channel) || Boolean(m[2]) !== (info.channel === 'development')) throw Error('Invalid channel provenance');
    return BigInt(m[1]);
  };
  const n = parse(next);
  if (current && (parse(current) >= n || current.channel !== next.channel)) throw Error('Channel rollback or duplicate publication rejected');
}

export function checkChannel(next, { releases, asset, ancestor }) {
  assertAdvance(next, null);
  const check = current => {
    if (current.version === next.version && current.sha === next.sha && current.channel === next.channel) return;
    assertAdvance(next, current);
    ancestor(current.sha, next.sha);
  };
  // Published releases fence old executions even if their pointer update failed.
  const published = releases.filter(r => !r.draft && /^v0\.2\.[0-9]+(-dev\.0)?$/.test(r.tag_name) && r.tag_name.endsWith('-dev.0') === (next.channel === 'development'));
  for (const release of published) {
    const provenance = release.assets.find(a => a.name === 'release-info.json');
    if (!provenance) throw Error('Published release provenance missing');
    const info = asset(provenance.id);
    if (`v${info.version}` !== release.tag_name || info.channel !== next.channel) throw Error('Published provenance mismatch');
    check(info);
  }
  const channels = releases.filter(r => r.tag_name === `channel-${next.channel}`);
  if (channels.length > 1) throw Error('Duplicate channel releases');
  const channel = channels[0];
  if (channel) {
    if (channel.draft || !channel.prerelease || channel.assets.length > 1 || channel.assets.some(a => a.name !== 'latest.json')) throw Error('Unexpected channel state');
    if (channel.assets[0]) {
      const current = asset(channel.assets[0].id);
      const release = published.find(r => r.tag_name === `v${current.version}`);
      const provenance = release?.assets.find(a => a.name === 'release-info.json');
      if (!provenance) throw Error('Current channel provenance missing');
      const info = asset(provenance.id);
      if (info.version !== current.version || info.channel !== next.channel) throw Error('Channel provenance mismatch');
      check(info);
    }
  }
  console.log(`Channel advance or identical recovery allowed: ${next.channel} ${next.version}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gh = args => execFileSync('gh', args, { encoding: 'utf8' });
  const repo = process.env.GITHUB_REPOSITORY;
  const next = JSON.parse(fs.readFileSync('release-info.json'));
  if (next.sha !== process.env.SOURCE_SHA || next.version !== process.env.VERSION || next.channel !== process.env.CHANNEL) throw Error('Publication inputs differ from artifacts');
  checkChannel(next, {
    releases: JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`])).flat(),
    asset: id => JSON.parse(gh(['api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${id}`])),
    ancestor: (a, b) => execFileSync('git', ['merge-base', '--is-ancestor', a, b]),
  });
}
