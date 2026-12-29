import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Pipe } from '../src-tauri/src/browser/runtime.mjs';

class BrowserProcess extends EventEmitter {
  stderr = new PassThrough();
  input = new PassThrough();
  output = new PassThrough();
  stdio = [null, null, this.stderr, this.input, this.output];
  exitCode: number | null = null;
  signalCode: string | null = null;
  killCount = 0;

  kill() { this.killCount++; }

  exit(code: number | null, signal: string | null = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit('exit', code, signal);
  }
}

test('#362: a broken CDP pipe reports the later exit and bounded, sanitized stderr', async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  const pending = [pipe.call('Target.setAutoAttach'), pipe.call('Browser.getVersion')];
  const rejected = pending.map(call => assert.rejects(call, (error: Error) => {
    assert.match(error.message, /^qa_pipe_disconnected exit=23 stderr=/);
    assert.match(error.message, /startup\.cc\(42\): final browser error"$/);
    assert.doesNotMatch(error.message, /discarded|synthetic-home|other-user/);
    assert.ok(error.message.length <= 300);
    return true;
  }));

  child.stderr.resume();
  child.stderr.write('discarded\n' + 'x'.repeat(8192) + '\n');
  child.stderr.write('profile: /private/var/folders/synthetic-home/has spaces\n');
  child.output.destroy(new Error('ECONNRESET'));
  const finished = new Promise<void>(resolve => setImmediate(() => {
    child.input.destroy(new Error('EPIPE'));
    child.exit(23);
    // Node can still deliver stderr after exit, before the child closes.
    child.stderr.once('end', () => {
      child.emit('close', 23, null);
      resolve();
    });
    child.stderr.end(String.raw`lock: C:\Users\other-user\profile with spaces` + '\n[123:456:1229/180000.000001:ERROR:base/startup.cc:42] final browser error\n');
  }));
  await Promise.all([...rejected, finished]);
});

test('#362 B1: shutdown handles a pipe error and signal without waiting for stderr', async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  const closing = pipe.close();
  child.input.emit('error', new Error('EPIPE'));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(child.killCount, 1, 'kill is requested before the diagnostics finish');
  child.exit(null, 'SIGTERM');
  // Deliberately leave stderr open and never emit child close.
  await closing;
  assert.equal(child.listenerCount('exit'), 1);

  const alreadyExiting = new BrowserProcess();
  const racedClose = new Pipe(alreadyExiting).close();
  alreadyExiting.input.emit('error', new Error('EPIPE'));
  alreadyExiting.exit(null, 'SIGTERM');
  await racedClose;
  assert.equal(alreadyExiting.killCount, 0);
});

test('#362 B2: a stderr error does not escape or close the CDP pipe', async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  child.stderr.emit('error', new Error('read ECONNRESET'));
  const reply = pipe.call('Browser.getVersion');
  child.output.write('{"id":1,"result":{"product":"fake"}}\0');
  assert.deepEqual(await reply, { product: 'fake' });
});

test('#362 M1: exit before the CDP error preserves the signal and drains stderr', async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  const rejected = assert.rejects(pipe.call('Browser.getVersion'), {
    message: 'qa_browser_exited exit=SIGTERM stderr="final browser error"',
  });
  child.exit(null, 'SIGTERM');
  child.output.emit('error', new Error('ECONNRESET'));
  child.stderr.write('final browser error\n');
  child.emit('close', null, 'SIGTERM');
  await rejected;
});

test('#362 M2: stderr omits lines with private paths and identifiers', async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  const rejected = assert.rejects(pipe.call('Browser.getVersion'), (error: Error) => {
    assert.match(error.message, /final browser error/);
    assert.doesNotMatch(error.message, /synthetic|example\.invalid|secret/);
    return true;
  });
  child.stderr.write([
    'file%3A%2F%2F%2FUsers%2Fsynthetic',
    'Library/synthetic/profile',
    'dir/Users/synthetic',
    'dir\x1b[31m/Users/synthetic',
    'example.invalid/synthetic?token=secret',
    'token=secret',
    'token: secret',
    'synthetic@example.invalid',
    'example.invalid',
    'final browser error',
  ].join('\n'));
  child.input.emit('error', new Error('EPIPE'));
  child.exit(23);
  child.emit('close', 23, null);
  await rejected;
});

test('#362 M3: the broker limit keeps the exit code and the end of stderr', async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  const rejected = assert.rejects(pipe.call('Browser.getVersion'), (error: Error) => {
    const brokerError = error.message.slice(0, 300);
    assert.equal(brokerError, error.message);
    assert.match(brokerError, /^qa_pipe_disconnected exit=23 stderr=/);
    assert.match(brokerError, /last warning\\nfinal browser error"$/);
    return true;
  });
  child.stderr.write('earlier warning\n'.repeat(120) + 'last warning\nfinal browser error\n');
  child.input.emit('error', new Error('EPIPE'));
  child.exit(23);
  child.emit('close', 23, null);
  await rejected;
});

async function stderrDiagnostic(stderr: string) {
  const child = new BrowserProcess();
  const call = new Pipe(child).call('Browser.getVersion');
  child.stderr.write(stderr);
  child.input.emit('error', new Error('EPIPE'));
  child.exit(23);
  child.emit('close', 23, null);
  return call.then(() => assert.fail('Expected a disconnected pipe'), (error: Error) => {
    assert.match(error.message, /^qa_pipe_disconnected exit=23 stderr=/);
    assert.ok(error.message.length <= 300);
    return JSON.parse(error.message.split(' stderr=')[1]) as string;
  });
}

test('#362: stderr table preserves Chrome diagnostics and hides private fragments', async t => {
  const diagnostics = [
    ['Profile creation', 'Failed to create <perfil>/SingletonLock: File exists (17)', 'Failed to create [omitido]'],
    ['Singleton lock', 'Could not open singleton lock: Permission denied (13)'],
    ['Socket directory', 'Failed to create socket directory.'],
    ['ProcessSingleton', 'Failed to create a ProcessSingleton for your profile directory. This means…'],
    ['Mach port', 'bootstrap_look_up org.chromium.Chromium.MachPortRendezvousServer.1: Permission denied (1100)'],
    ['Sandbox', 'bootstrap_check_in …MachPortRendezvousServer.1234: Permission denied (1100)'],
    ['GPU launch', 'GPU process launch failed: error_code=1003'],
    ['GPU exit', 'GPU process exited unexpectedly: exit_code=15'],
    ['GPU unusable', "GPU process isn't usable. Goodbye."],
    ['GPU crash', 'The GPU process has crashed 3 time(s)'],
    ['Keychain', 'Keychain lookup failed: … (-25293)'],
    ['Missing library', 'dyld[1234]: Library not loaded: @rpath/…', 'dyld[1234]: Library not loaded: [omitido]'],
    ['Loader reason', '  Reason: tried: no such file', 'Reason: tried: no such file'],
    ['Pipe write', 'write() failed: Broken pipe (32)'],
    ['Pipe read', 'Connection terminated while reading from pipe'],
    ['Pipe failure', 'Could not write into pipe'],
    ['Registry watcher', 'Error observing HKLM: 5'],
    ['Registry value', 'Missing value path for key Software\\Google\\…', 'Missing value path for key [omitido]'],
    ['Update', 'LaunchUpdateCmdElevatedAndWait:  hr = 80070002 with exit code: 32'],
    ['Update hex', 'LaunchUpdateCmdElevatedAndWait: hr = 0x8007000e with exit code: 32'],
    ['Negative exit', 'GPU process exited unexpectedly: exit_code=-1073741819'],
    ['Parenthesized error', 'Launch failed (error=5), code=-25293.'],
    ['Account', 'Edge does not support fetching account capabilities'],
    ['Policy', 'No machine level policy manager exists.'],
  ];
  for (const [label, raw, expected = raw] of diagnostics) {
    await t.test(label, async () => {
      const source = label === 'Profile creation' ? 'process_singleton_posix.cc' : 'startup.cc';
      assert.equal(await stderrDiagnostic(`[123:456:1229/180000.000001:ERROR:private-dir/${source}:42] ${raw}`), `${source}(42): ${expected}`);
    });
  }
  await t.test('Early Chrome header without pid:tid', async () => {
    assert.equal(
      await stderrDiagnostic(String.raw`[1229/105445.458:ERROR:chrome\app\chrome_main_delegate.cc:1252] Remote debugging pipe file descriptors are not open.`),
      'chrome_main_delegate.cc(1252): Remote debugging pipe file descriptors are not open.',
    );
  });

  const privateValues = [
    String.raw`C:\Users\synthetic name\profile`, 'C:/Users/synthetic/profile',
    String.raw`\\synthetic.invalid\share`, '//synthetic.invalid/share', String.raw`\??\C:\Users\synthetic\profile`,
    '/Users/synthetic name/profile', '--user-data-dir=/var/synthetic/profile',
    'file:///Users/synthetic/profile', 'file:/Users/synthetic/profile', 'https://synthetic.invalid/?token=secret',
    '~/synthetic/profile', 'file%3A%2F%2F%2FUsers%2Fsynthetic', 'synthetic.invalid/path?token=secret',
    'token=secret', 'token: secret', 'key="secret with spaces"', 'token=123456789',
    '"user-name" = "synthetic name";', '"token"=abc-secret', 'user[0]=synthetic', 'user:=synthetic', 'contraseñ=synthetic', 'user=secret synthetic',
    '../Users/synthetic/x', './Users/synthetic', 'dir-/Users/synthetic', 'Library/synthetic/x', '~synthetic/Library',
    '"synthetic name/path with spaces"',
    'dir\x1b[31m/Users/synthetic/x', 'synthetic@machine.local', 'synthetic.invalid',
  ];
  for (const [index, raw] of privateValues.entries()) {
    await t.test(`privacy case ${index + 1}`, async () => {
      const result = await stderrDiagnostic(`Could not open: ${raw}`);
      assert.match(result, /^Could not open: .*\[omitido\]/);
      assert.doesNotMatch(result, /synthetic|machine\.local|secret|123456789/);
    });
  }
  await t.test('U+2028 and U+2029 act as line breaks', async () => {
    assert.equal(await stderrDiagnostic('Could not open: /Users/synthetic\u2028final browser error'), 'Could not open: [omitido]\nfinal browser error');
    assert.equal(await stderrDiagnostic('Could not open: /Users/synthetic\u2029/Users/other'), 'Could not open: [omitido]\n[omitido]');
    assert.equal(await stderrDiagnostic('synthetic@machine.local\u2028/Users/synthetic/profile'), '[2 líneas omitidas]');
  });
  assert.equal(await stderrDiagnostic('Request to https://synthetic.invalid/path?token=secret failed: access denied.'),
    'Request to [omitido] failed: access denied.');
  assert.equal(await stderrDiagnostic('synthetic@machine.local\n/Users/synthetic/profile'), '[2 líneas omitidas]');
  assert.equal(await stderrDiagnostic('/Users/synthetic/' + 'é'.repeat(3000)), '[1 línea omitida]');
});

test('#362: a disconnected pipe without an exit settles and removes its close listener', { timeout: 2000 }, async () => {
  const child = new BrowserProcess();
  const pipe = new Pipe(child);
  const rejected = assert.rejects(pipe.call('Target.setAutoAttach'), {
    message: 'qa_pipe_disconnected exit=unknown stderr=""',
  });
  child.input.destroy(new Error('EPIPE'));
  await rejected;
  assert.equal(child.listenerCount('close'), 0);
});
