import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export function verifyPlatformFile(path, { platform = process.platform, run = execFileSync } = {}) {
  const options = { encoding: 'utf8', timeout: 60_000, windowsHide: true };
  if (platform === 'win32') {
    // Windows PowerShell must load its own modules even when Node came from PowerShell 7.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
    env.FILIGRANAS_SIGNATURE_FILE = path;
    const command = [
      "$ErrorActionPreference = 'Stop'",
      '$signature = Get-AuthenticodeSignature -LiteralPath $env:FILIGRANAS_SIGNATURE_FILE -ErrorAction Stop',
      "[Console]::WriteLine(('{0}:{1}' -f $signature.Status, $signature.SignatureType))",
    ].join('; ');
    const status = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { ...options, env }).trim();
    if (status !== 'Valid:Authenticode') throw Error('Invalid Authenticode signature for ' + basename(path) + ': ' + status);
  } else if (platform === 'darwin') {
    const app = path.endsWith('.app');
    run('codesign', ['--verify', ...(app ? ['--deep'] : []), '--strict', path], options);
    run('spctl', ['--assess', '--type', app ? 'execute' : 'open', ...(!app ? ['--context', 'context:primary-signature'] : []), path], options);
    run('xcrun', ['stapler', 'validate', path], options);
  } else {
    throw Error('Platform signature verification requires Windows or macOS');
  }
}

export function verifyPlatformSignatures(files, { platform = process.platform, run = execFileSync } = {}) {
  if (platform !== 'win32' && platform !== 'darwin') throw Error('Platform signature verification requires Windows or macOS');
  const windows = platform === 'win32';
  const suffix = windows ? '-setup.exe' : '.dmg';
  const installers = [...files].filter(([name]) => name.endsWith(suffix));
  if (installers.length !== (windows ? 1 : 2)) throw Error('Platform installer matrix differs');

  const directory = fs.mkdtempSync(join(tmpdir(), 'filigranas-platform-signature-'));
  try {
    for (const [index, [name, bytes]] of installers.entries()) {
      const file = join(directory, 'installer-' + index + (windows ? '.exe' : '.dmg'));
      try {
        fs.writeFileSync(file, bytes);
        verifyPlatformFile(file, { platform, run });
      } catch (error) {
        throw Error('Platform signature check failed for ' + name + ': ' + error.message, { cause: error });
      } finally {
        fs.rmSync(file, { force: true });
      }
    }
  } finally {
    fs.rmdirSync(directory);
  }
  return installers.map(([name]) => name);
}
