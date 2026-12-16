// Optional T50 wire trace. Keep the stream unchanged and log only RPC metadata.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';

const [verb, ...args] = process.argv.slice(2);
const child = spawn(process.env.FILIGRANAS_T50_OPENCODE, [verb, ...args], {
  env: process.env, windowsHide: true,
  stdio: verb === 'acp' ? ['pipe', 'pipe', 'ignore'] : 'inherit',
});
let trace;
if (verb === 'acp') {
  trace = createWriteStream(join(process.env.FILIGRANAS_T50_TRACE_DIR, 'acp-' + process.pid + '.jsonl'), { flags: 'wx' });
  const calls = new Map();
  function observe(direction) {
    let line = '';
    return new Transform({
      transform(chunk, _encoding, done) {
        line += chunk.toString('utf8');
        let end;
        while ((end = line.indexOf('\n')) !== -1) {
          const raw = line.slice(0, end);
          line = line.slice(end + 1);
          let message;
          try { message = JSON.parse(raw); } catch { continue; }
          const { id, method, params, result, error } = message;
          const clientCall = direction === 'to-provider' && method && id !== undefined;
          if (clientCall) calls.set(id, method);
          const reply = direction === 'from-provider' && !method && calls.get(id);
          if (reply) calls.delete(id);
          const session = params?.sessionId ?? result?.sessionId;
          const update = params?.update?.sessionUpdate;
          trace.write(JSON.stringify({
            at: Date.now(), direction, id, method: method ?? (reply || undefined),
            session: typeof session === 'string' ? createHash('sha256').update(session).digest('hex').slice(0, 12) : undefined,
            kind: update, stop: result?.stopReason, error: error?.code,
          }) + '\n');
        }
        // The metadata observer must never buffer an unbounded line.
        if (line.length > 1024 * 1024) line = '';
        done(null, chunk);
      },
    });
  }
  process.stdin.pipe(observe('to-provider')).pipe(child.stdin);
  child.stdout.pipe(observe('from-provider')).pipe(process.stdout);
  child.stdin.on('error', () => process.stdin.pause());
}
child.once('error', error => {
  trace?.write(JSON.stringify({ at: Date.now(), processError: error.code }) + '\n');
  process.exitCode = 1;
});
child.once('close', (code, signal) => {
  process.stdin.pause();
  trace?.end(JSON.stringify({ at: Date.now(), exit: code, signal }) + '\n');
  process.exitCode = code ?? 1;
});
