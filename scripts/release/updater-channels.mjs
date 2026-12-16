import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

function fingerprint(key) {
  const lines = Buffer.from(key, 'base64').toString().trimEnd().split(/\r?\n/);
  const bytes = Buffer.from(lines[1] ?? '', 'base64');
  if (lines.length !== 2 || bytes.length !== 42 || bytes.subarray(0, 2).toString() !== 'Ed') {
    throw Error('Invalid updater public key');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

export function sourceUpdater(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('Invalid updater source SHA');
  return JSON.parse(execFileSync('git', ['show', sha + ':src-tauri/tauri.conf.json'], { encoding: 'utf8' })).plugins.updater;
}

export function rotationInfo(updater) {
  const generation = updater?.channelGeneration === undefined ? 1 : updater.channelGeneration;
  const bridge = updater?.channelBridge === undefined ? false : updater.channelBridge;
  if (!Number.isInteger(generation) || generation < 1 || generation > 0xffff_ffff || typeof bridge !== 'boolean') {
    throw Error('Invalid updater generation or bridge');
  }
  if (generation === 1 && !bridge) return undefined;
  const key = fingerprint(updater.pubkey);
  const alternates = (updater.rotationPubkeys ?? []).map(fingerprint);
  const rotation = { generation, bridge, key, alternates };
  validateRotation(rotation);
  return rotation;
}

export const updaterFingerprint = fingerprint;

export function validateRotation(rotation) {
  if (rotation === undefined) return;
  if (!rotation || !Number.isInteger(rotation.generation) || rotation.generation < 2 || rotation.generation > 0xffff_ffff
    || typeof rotation.bridge !== 'boolean' || !Array.isArray(rotation.alternates)
    || (rotation.bridge && !rotation.alternates.length)) throw Error('Invalid release rotation provenance');
  const keys = [rotation.key, ...rotation.alternates];
  if (keys.some(key => typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key))
    || new Set(keys).size !== keys.length) throw Error('Invalid release rotation keys');
}

export function sameRotation(actual, expected) {
  validateRotation(actual);
  validateRotation(expected);
  if (!actual || !expected) return actual === expected;
  return actual.generation === expected.generation && actual.bridge === expected.bridge && actual.key === expected.key
    && actual.alternates.length === expected.alternates.length && actual.alternates.every((key, index) => key === expected.alternates[index]);
}

export function channelTag(channel, generation = 1) {
  if (!['development', 'stable'].includes(channel) || !Number.isInteger(generation) || generation < 1 || generation > 0xffff_ffff) {
    throw Error('Invalid update channel');
  }
  return 'channel-' + channel + (generation === 1 ? '' : '-v' + generation);
}

export function publicationTags(info) {
  const generation = info.rotation?.generation ?? 1;
  const current = channelTag(info.channel, generation);
  return info.rotation?.bridge ? [current, channelTag(info.channel, generation - 1)] : [current];
}
