import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { channelTag, publicationTags, rotationInfo, sourceUpdater } from './updater-channels.mjs';

const { RELEASE_PROBE_VERSION: version, RELEASE_PROBE_CHANNEL: channel, RELEASE_PROBE_GENERATION: generation, GITHUB_ENV } = process.env;
if (!/^0\.2\.[1-9][0-9]*(-dev\.0)?$/.test(version ?? '')
  || !/^[1-9][0-9]*$/.test(generation ?? '')
  || version.endsWith('-dev.0') !== (channel === 'development')) throw Error('Invalid updater probe input');
const tag = channelTag(channel, Number(generation));
const sha = execFileSync('git', ['rev-parse', '--verify', 'refs/tags/v' + version + '^{commit}'], { encoding: 'utf8' }).trim();
const updater = sourceUpdater(sha);
if (!publicationTags({ channel, rotation: rotationInfo(updater) }).includes(tag)) throw Error('The requested release does not publish to this channel generation');
const key = updater.pubkey.trim();
if (!/^[A-Za-z0-9+/]+={0,2}$/.test(key)) throw Error('Invalid updater public key encoding');
fs.appendFileSync(GITHUB_ENV, 'RELEASE_PROBE_ENDPOINT=https://github.com/ProyectoGT/filigranas-ide/releases/download/' + tag
  + '/latest.json\nFILIGRANAS_UPDATER_PUBLIC_KEY=' + key + '\n');
