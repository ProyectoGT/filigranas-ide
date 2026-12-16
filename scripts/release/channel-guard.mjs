import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { compareSemver } from './check-monotonic.mjs';
import { channelTag, sameRotation, sourceUpdater, updaterFingerprint, validateRotation } from './updater-channels.mjs';

export function assertAdvance(next, current) {
  const parse = info => {
    validateRotation(info.rotation);
    const m = /^0\.2\.(\d+)(-dev\.0)?$/.exec(info.version || '');
    if (!m || !/^[0-9a-f]{40}$/.test(info.sha || '') || !['development', 'stable'].includes(info.channel) || Boolean(m[2]) !== (info.channel === 'development')) throw Error('Invalid channel provenance');
    return BigInt(m[1]);
  };
  const n = parse(next);
  if (current && (parse(current) >= n || current.channel !== next.channel)) throw Error('Channel rollback or duplicate publication rejected');
}

export function checkChannel(next, { releases, asset, ancestor, updater = sourceUpdater }) {
  assertAdvance(next, null);
  const check = current => {
    if (current.version === next.version && current.sha === next.sha && current.channel === next.channel) {
      if (!sameRotation(current.rotation, next.rotation)) throw Error('Published rotation differs from requested provenance');
      return;
    }
    assertAdvance(next, current);
    ancestor(current.sha, next.sha);
  };
  // Published releases fence old executions even if their pointer update failed.
  const published = releases.filter(r => !r.draft && /^v0\.2\.[0-9]+(-dev\.0)?$/.test(r.tag_name) && r.tag_name.endsWith('-dev.0') === (next.channel === 'development'));
  const provenanceByVersion = new Map();
  for (const release of published) {
    const provenance = release.assets.find(a => a.name === 'release-info.json');
    if (!provenance) throw Error('Published release provenance missing');
    const info = asset(provenance.id);
    if (`v${info.version}` !== release.tag_name || info.channel !== next.channel) throw Error('Published provenance mismatch');
    check(info);
    if (provenanceByVersion.has(info.version)) throw Error('Duplicate release provenance');
    provenanceByVersion.set(info.version, info);
  }

  const readPointer = generation => {
    const channels = releases.filter(r => r.tag_name === channelTag(next.channel, generation));
    if (channels.length > 1) throw Error('Duplicate channel releases');
    const channel = channels[0];
    if (!channel) return undefined;
    if (channel.draft || !channel.prerelease || channel.assets.length > 1 || channel.assets.some(a => a.name !== 'latest.json')) throw Error('Unexpected channel state');
    const pointer = channel.assets[0];
    if (!pointer || (pointer.state === 'starter' && pointer.size === 0)) return undefined;
    const manifest = asset(pointer.id);
    const info = provenanceByVersion.get(manifest.version);
    if (!info) throw Error('Current channel provenance missing');
    const release = published.find(r => r.tag_name === `v${info.version}`);
    const immutableManifest = release.assets.find(a => a.name === 'latest.json');
    if (!immutableManifest?.digest || immutableManifest.digest !== pointer.digest) {
      throw Error('Channel manifest differs from its published release');
    }
    check(info);
    return info;
  };

  const generationOf = info => info?.rotation?.generation ?? 1;
  const generation = generationOf(next);
  const publishedInfo = [...provenanceByVersion.values()];
  if (publishedInfo.some(info => generationOf(info) > generation)) throw Error('Updater generation rollback');
  const current = readPointer(generation);
  if (next.rotation?.bridge) {
    if (publishedInfo.some(info => generationOf(info) === generation && info.version !== next.version)
      || (current && current.version !== next.version)) throw Error('Updater generation already has a bridge or release');
    let previous = readPointer(generation - 1);
    // A clobber interrupted after deletion can leave the old pointer missing.
    // Reconcile it only when the exact bridge is already live on the new feed.
    if (!previous && current?.version === next.version) {
      previous = publishedInfo.filter(info => generationOf(info) === generation - 1)
        .sort((a, b) => compareSemver(b.version, a.version))[0];
    }
    if (previous?.version !== next.version) {
      if (!previous) {
        if (generation !== 2 || publishedInfo.some(info => generationOf(info) < generation)) throw Error('Previous updater channel is missing');
      } else {
        const previousKey = previous.rotation?.key ?? updaterFingerprint(updater(previous.sha).pubkey);
        if (generationOf(previous) !== generation - 1 || previous.rotation?.bridge || previousKey !== next.rotation.key) {
          throw Error('Bridge must be signed with the previous channel key');
        }
      }
    }
  } else if (next.rotation) {
    const bridge = readPointer(generation - 1);
    if (generationOf(bridge) !== generation || !bridge?.rotation?.bridge || generationOf(current) !== generation
      || (current.rotation.bridge && current.version !== bridge.version)) {
      throw Error('Publish the verified bridge to both updater channels first');
    }
    const allowed = current.rotation.bridge ? bridge.rotation.alternates.includes(next.rotation.key) : current.rotation.key === next.rotation.key;
    if (!allowed) throw Error('Release signing key is not trusted by the bridge or active channel');
  } else if (current && current.sha !== next.sha) {
    if (updaterFingerprint(updater(current.sha).pubkey) !== updaterFingerprint(updater(next.sha).pubkey)) {
      throw Error('Changing the signing key requires an updater bridge');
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
