// Launch an isolated, local Windows T50 run with the pinned Qwen GGUF.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

assert.equal(process.platform, 'win32');
assert.equal(process.argv.length, 7,
  'Uso: node windows-h5-t50-local.mjs filigranas-h5.exe llama-server.exe opencode.exe modelo.gguf segundos');
const [binary, llama, opencode, model] = process.argv.slice(2, 6).map(path => resolve(path));
const seconds = Number(process.argv[6]);
assert.ok(Number.isSafeInteger(seconds) && seconds > 0);
assert.equal(basename(opencode).toLowerCase(), 'opencode.exe');
const digest = createHash('sha256');
for await (const chunk of createReadStream(model)) digest.update(chunk);
assert.equal(digest.digest('hex'), '1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32',
  'El modelo debe ser el GGUF oficial Qwen2.5-Coder-0.5B-Instruct Q4_K_M verificado');

const work = await mkdtemp(join(tmpdir(), 'filigranas-t50-local-'));
console.log('Registros de T50: ' + work);
const port = '14637';
const endpoint = 'http://127.0.0.1:' + port;
try {
  await fetch(endpoint + '/health', { signal: AbortSignal.timeout(1000) });
  throw Error('El puerto del modelo ya responde');
} catch (error) {
  if (error.cause?.code !== 'ECONNREFUSED') throw error;
}

const key = randomBytes(24).toString('hex');
const modelId = 'h5local/qwen-t50';
const output = await open(join(work, 'llama.stdout.log'), 'w');
const errors = await open(join(work, 'llama.stderr.log'), 'w');
const server = spawn(llama, [
  '-m', model, '--host', '127.0.0.1', '--port', port, '--alias', 'qwen-t50',
  '-ngl', '0', '-t', '4', '-c', '8192', '-np', '2', '-n', '160', '--api-key', key,
], { cwd: work, windowsHide: true, stdio: ['ignore', output.fd, errors.fd] });
let launchError;
server.once('error', error => { launchError = error; });
const serverExit = new Promise(resolve => server.once('close', resolve));
await output.close();
await errors.close();
try {
  let ready = false;
  const deadline = Date.now() + 120_000;
  do {
    if (launchError) throw launchError;
    assert.equal(server.exitCode, null, 'llama.cpp terminó antes de cargar el modelo');
    const status = await fetch(endpoint + '/health', { signal: AbortSignal.timeout(1000) })
      .then(reply => reply.json()).catch(() => undefined);
    ready = status?.status === 'ok';
    if (!ready) await delay(250);
  } while (!ready && Date.now() < deadline);
  assert.ok(ready, 'llama.cpp no cargó el modelo en 120 s. Registro: ' + join(work, 'llama.stderr.log'));
  await mkdir(join(work, 'acp-config'));
  const env = {
    ...process.env,
    Path: dirname(opencode) + ';' + (process.env.Path ?? process.env.PATH ?? ''),
    XDG_CONFIG_HOME: join(work, 'xdg-config'), XDG_DATA_HOME: join(work, 'xdg-data'),
    XDG_CACHE_HOME: join(work, 'xdg-cache'), XDG_STATE_HOME: join(work, 'xdg-state'),
    OPENCODE_CONFIG_DIR: join(work, 'acp-config'),
    OPENCODE_TEST_HOME: work,
    OPENCODE_DISABLE_CLAUDE_CODE: 'true', OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true', OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
    OPENCODE_DISABLE_LSP_DOWNLOAD: 'true',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: modelId, small_model: modelId, enabled_providers: ['h5local'],
      autoupdate: false, share: 'disabled', permission: 'deny',
      agent: { build: { prompt: 'Answer the synthetic benchmark question in plain text. Do not call tools.' } },
      provider: { h5local: {
        name: 'H5 local', npm: '@ai-sdk/openai-compatible',
        options: { baseURL: endpoint + '/v1', apiKey: key },
        models: { 'qwen-t50': { name: 'Qwen T50', limit: { context: 4096, output: 160 } } },
      } },
    }),
    FILIGRANAS_H5_SOAK_LOCAL_MODEL: modelId,
    FILIGRANAS_H5_SOAK_SECONDS: String(seconds),
  };
  delete env.PATH;
  if (process.env.FILIGRANAS_H5_T50_TRACE_ACP === '1') {
    const traceBin = join(work, 'trace-bin');
    await mkdir(traceBin);
    await writeFile(join(traceBin, 'opencode.cmd'),
      '@echo off\r\n"%FILIGRANAS_T50_TRACE_NODE%" "%FILIGRANAS_T50_TRACE_SCRIPT%" %*\r\n');
    env.Path = traceBin + ';' + env.Path;
    env.FILIGRANAS_T50_TRACE_NODE = process.execPath;
    env.FILIGRANAS_T50_TRACE_SCRIPT = fileURLToPath(new URL('./windows-h5-t50-acp-trace.mjs', import.meta.url));
    env.FILIGRANAS_T50_OPENCODE = opencode;
    env.FILIGRANAS_T50_TRACE_DIR = work;
  }
  const runner = fileURLToPath(new URL('./windows-h5-nativo.mjs', import.meta.url));
  const child = spawn(process.execPath, [runner, binary], { env, windowsHide: true, stdio: 'inherit' });
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  assert.deepEqual(result, { code: 0, signal: null }, 'El ensayo nativo de streaming falló');
} finally {
  if (server.exitCode === null && server.signalCode === null) server.kill();
  await serverExit;
}
