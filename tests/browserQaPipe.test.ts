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
    assert.match(error.message, /profile: \[path\].*lock: \[path\].*ERROR:base\/startup\.cc:42\] final browser error/);
    assert.doesNotMatch(error.message, /discarded|synthetic-home|other-user/);
    assert.ok(error.message.length < 4300);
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
    child.stderr.end(String.raw`lock: C:\Users\other-user\profile with spaces` + '\n[ERROR:base/startup.cc:42] final browser error\n');
  }));
  await Promise.all([...rejected, finished]);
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
