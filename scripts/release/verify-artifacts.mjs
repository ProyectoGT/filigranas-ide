import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

// Verify the Tauri minisign payload, key identity and authenticated version comment.
export function verifyPackage(bytes, encodedSignature, encodedKey, version) {
  const key = Buffer.from(encodedKey.trim(), 'base64').toString().trim().split(/\r?\n/);
  const lines = Buffer.from(encodedSignature.trim(), 'base64').toString().trim().split(/\r?\n/);
  if (key.length !== 2 || lines.length !== 4 || !lines[2].startsWith('trusted comment: ')) throw Error('Invalid minisign envelope');
  const pk = Buffer.from(key[1], 'base64');
  const sig = Buffer.from(lines[1], 'base64');
  if (pk.length !== 42 || sig.length !== 74 || pk.subarray(0, 2).toString() !== 'Ed' || !pk.subarray(2, 10).equals(sig.subarray(2, 10))) throw Error('Invalid signing key identity');
  const algorithm = sig.subarray(0, 2).toString();
  if (!['Ed', 'ED'].includes(algorithm)) throw Error('Unsupported signature algorithm');
  const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pk.subarray(10)]), type: 'spki', format: 'der' });
  const signature = sig.subarray(10);
  const comment = lines[2].slice('trusted comment: '.length);
  if (!verify(null, algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes, publicKey, signature)
    || !verify(null, Buffer.concat([signature, Buffer.from(comment)]), publicKey, Buffer.from(lines[3], 'base64'))) throw Error('Invalid package or trusted comment signature');
  if (comment.split('\t').find(f => f.startsWith('version:')) !== `version:${version}`) throw Error('Signed version mismatch');
}
export const targets = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc'];
export function verifyArtifacts(root, info, publicKey, selected = targets) {
  for (const target of selected) {
    const dir = path.join(root, target);
    const signatures = fs.readdirSync(dir).filter(n => n.endsWith('.sig'));
    if (signatures.length !== 1) throw Error(`Exactly one updater signature required: ${target}`);
    const sig = path.join(dir, signatures[0]);
    verifyPackage(fs.readFileSync(sig.slice(0, -4)), fs.readFileSync(sig, 'utf8'), publicKey, info.version);
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', [fileURLToPath(new URL('./verify-package-metadata.py', import.meta.url)), sig.slice(0, -4), target, info.version], { stdio: 'inherit' });
    if (target.endsWith('msvc') && process.env.RELEASE_NATIVE_BINARY) execFileSync(process.platform === 'win32' ? 'python' : 'python3', [fileURLToPath(new URL('./verify-package-metadata.py', import.meta.url)), process.env.RELEASE_NATIVE_BINARY, target, info.version, '--binary'], { stdio: 'inherit' });
    console.log(`Verified Tauri signature and version: ${target} ${info.version}`);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyArtifacts(process.argv[2] || 'release-artifacts', JSON.parse(fs.readFileSync('release-info.json')), process.env.FILIGRANAS_UPDATER_PUBLIC_KEY, process.env.TARGET ? [process.env.TARGET] : targets);
}
