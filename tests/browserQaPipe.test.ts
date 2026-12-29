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
    assert.match(error.message, /stderr="final browser error"$/);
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
