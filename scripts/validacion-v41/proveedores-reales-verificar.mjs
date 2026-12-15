#!/usr/bin/env node
// Batería reproducible de proveedores y herramientas reales (CA-01, CA-06, CA-09).
//
// Fase 1 (por defecto): 0 cuota de modelos, 0 mutaciones en GitHub, sin perfiles
// reales de Filigranas ni credenciales del llavero, sin crear ninguna .app.
//   node scripts/validacion-v41/proveedores-reales-verificar.mjs
//
// Fase 2 (opt-in, GASTA CUOTA: un turno mínimo por proveedor). Exige las dos cosas:
//   FILIGRANAS_PAID_TURN="AUTORIZO EL GASTO" node scripts/validacion-v41/proveedores-reales-verificar.mjs --with-paid-turn
//
// Opciones: --only id1,id2 (ejecuta solo esos checks) · --no-write (no vuelca resultados).
// Las salidas se sanean (tokens, cabeceras Bearer, correos y rutas personales) antes de escribirse.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'docs/validacion-v41/aceptacion-proveedores-reales');
const MANIFEST = 'src-tauri/Cargo.toml';
const args = process.argv.slice(2);
const withPaidTurn = args.includes('--with-paid-turn');
const noWrite = args.includes('--no-write');
const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null;
const PAID_OK = process.env.FILIGRANAS_PAID_TURN === 'AUTORIZO EL GASTO' && !process.env.CI;
if (withPaidTurn && !PAID_OK) {
  console.error('--with-paid-turn exige FILIGRANAS_PAID_TURN="AUTORIZO EL GASTO" y nunca se ejecuta en CI.');
  process.exit(2);
}

// ---------- saneado ----------
const HOME = homedir();
export function sanitize(text) {
  return String(text)
    .replace(/\b(gh[opsur]_|github_pat_)[A-Za-z0-9_]{8,}/g, '$1[REDACTED]')
    .replace(/\bsk-(ant-)?[A-Za-z0-9_-]{8,}/g, 'sk-[REDACTED]')
    .replace(/\bxox[abposr]-[A-Za-z0-9-]{8,}/g, 'xox-[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza[REDACTED]')
    .replace(/(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [REDACTED]')
    .replace(/(Token:\s*)\S+/g, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[JWT REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
    .split(HOME).join('~')
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
}
const tail = (text, lines = 25) => sanitize(text).trimEnd().split('\n').slice(-lines).join('\n');

// ---------- ejecución ----------
function run(cmd, argv, { timeout = 60_000, cwd = ROOT, env = process.env } = {}) {
  return new Promise((done) => {
    const started = Date.now();
    let out = '';
    let child;
    try {
      child = spawn(cmd, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (error) {
      return done({ code: null, out: String(error), ms: 0, missing: true });
    }
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} out += `\n[timeout ${timeout} ms]`; }, timeout);
    child.on('error', (error) => { clearTimeout(timer); done({ code: null, out: String(error), ms: Date.now() - started, missing: error.code === 'ENOENT' }); });
    child.on('close', (code) => { clearTimeout(timer); done({ code, out, ms: Date.now() - started }); });
  });
}

const which = async (bin) => (await run('/usr/bin/which', [bin])).code === 0;

function cargoArgs(test) {
  return ['test', '--locked', '--manifest-path', MANIFEST, '--lib', '--', '--ignored', '--exact', test, '--nocapture'];
}

// ---------- catálogo ----------
const fase1 = [
  ...['claude', 'codex', 'opencode', 'agy', 'gh'].map((bin) => ({
    id: `cli-${bin}-version`, group: 'descubrimiento', reqs: ['RF-04', 'CA-01'], needs: bin,
    title: `${bin} --version`, cmd: bin, argv: ['--version'], timeout: 30_000,
  })),
  {
    id: 'gh-auth-status', group: 'descubrimiento', reqs: ['RF-18', 'CA-01'], needs: 'gh',
    title: 'gh auth status (token saneado)', cmd: 'gh', argv: ['auth', 'status', '--hostname', 'github.com'], timeout: 30_000,
  },
  {
    id: 'cargo-real-tools', group: 'descubrimiento', reqs: ['RF-04', 'CA-01'], needs: 'cargo',
    title: 'tools::tests::real_tools (versión y sesión de cada CLI, 0 cuota)', cargo: 'tools::tests::real_tools', timeout: 1_800_000,
  },
  {
    id: 'github-issues-read-only', group: 'github', reqs: ['RF-18', 'LAR-07'], needs: 'gh',
    title: 'GitHub real solo lectura (0 mutaciones)', cargo: 'delivery::github_issues::tests::real_github_issues_read_only', timeout: 1_800_000,
  },
  {
    id: 'codex-app-server-sandbox', group: 'codex', reqs: ['RF-04', 'CA-08'], needs: 'codex',
    title: 'Codex app-server + sandbox real (sin modelo, hilo ni prompt)', cargo: 'codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write', timeout: 600_000,
  },
  {
    id: 'agy-sandbox-native', group: 'antigravity', reqs: ['RF-04', 'CA-08'], needs: '/usr/bin/sandbox-exec',
    title: 'Antigravity: política macOS sobre operaciones nativas y descendientes', cargo: 'antigravity::tests::macos_policy_is_effective_for_native_operations_and_descendants', timeout: 600_000,
  },
  {
    id: 'agy-acp-no-mcp-autostart', group: 'antigravity', reqs: ['RF-04', 'CA-08'], needs: 'agy',
    title: 'Antigravity real: agy acp initialize + session/new, sin MCP no autorizado (sends no model prompt)', cargo: 'antigravity::tests::real_antigravity_does_not_autostart_workspace_mcp', timeout: 600_000,
    hint: 'Si responde "Authentication required", agy no tiene sesión válida en el perfil gestionado del sandbox: iniciar sesión con `agy acp --login` (acción del usuario) y repetir. No se toca la credencial personal.',
  },
  {
    id: 'agy-studio-policy', group: 'antigravity', reqs: ['RF-04', 'RF-13', 'CA-08'], needs: '/usr/bin/sandbox-exec',
    title: 'Antigravity Studio: política contiene descendientes sin modelo', cargo: 'antigravity::tests::studio_policy_contains_descendants_without_a_model', timeout: 600_000,
  },
  {
    id: 'opencode-acp-initialize', group: 'opencode', reqs: ['RF-04'], needs: 'opencode',
    title: 'OpenCode ACP: solo initialize en directorio temporal (sin session/prompt)', probe: opencodeInitialize, timeout: 60_000,
  },
  {
    id: 'studio-chrome-loopback', group: 'studio', reqs: ['RF-13', 'RF-14'], needs: null,
    title: 'Studio: captura real con Chrome sobre loopback 127.0.0.1', cargo: 'studio::design::tests::captures_real_local_page_at_the_requested_size', timeout: 600_000,
  },
  {
    id: 'browser-qa-public-https', group: 'studio', reqs: ['RF-14'], needs: 'node',
    title: 'Browser QA: GET de solo lectura a https://example.com (red pública, inocuo)', cargo: 'browser::qa_runtime::tests::real_public_https_browser', timeout: 600_000,
    hint: 'net::ERR_CONNECTION_CLOSED: la red de esta máquina corta TLS hacia example.com. Contraprueba fuera de Filigranas: `curl -sS https://example.com` → `(35) Recv failure: Connection reset by peer`. Repetir desde otra red.',
  },
  {
    id: 'sbx-claude-policy-lifecycle', group: 'sandbox', reqs: ['RF-06', 'CA-09'], needs: 'sbx',
    title: 'sbx: microVM claude, política de red y diff (zero API quota)', cargo: 'sandbox::tests::real_sbx_claude_policy_and_diff_lifecycle', timeout: 1_200_000,
    hint: 'sbx_daemon_stopped_or_unavailable: sbx v0.55.x está instalado pero su daemon (`sbx daemon`) no estaba en marcha; no se arranca desde la batería para no cambiar el estado de la máquina. Arrancarlo y repetir con `--only sbx-claude-policy-lifecycle`.',
  },
];

// Fase 2: un turno mínimo por proveedor. Solo con --with-paid-turn y autorización expresa.
const fase2 = [
  { id: 'paid-claude-permission', group: 'fase2', reqs: ['RF-04', 'CA-06'], needs: 'claude', title: 'Claude: turno real con permiso', cargo: 'claude::tests::real_claude_permission', timeout: 900_000 },
  { id: 'paid-codex-turn', group: 'fase2', reqs: ['RF-04', 'CA-06'], needs: 'codex', title: 'Codex: turno real app-server', cargo: 'codex::tests::real_codex_turn', timeout: 900_000 },
  { id: 'paid-opencode-turn', group: 'fase2', reqs: ['RF-04', 'CA-06'], needs: 'opencode', title: 'OpenCode: turno real ACP', cargo: 'acp::tests::real_opencode_turn', timeout: 900_000 },
  { id: 'paid-agy-tiny-prompt', group: 'fase2', reqs: ['RF-04', 'RF-13', 'CA-06'], needs: 'agy', title: 'Antigravity: one tiny model prompt (Studio)', cargo: 'antigravity::tests::real_studio_structured_turn', timeout: 900_000 },
  {
    id: 'paid-next3-nativo', group: 'fase2', reqs: ['CA-06'], needs: null, manual: true,
    title: 'tests/next3_nativo.mjs con perfil aislado (identifier com.filigranas.ide.next3prueba)',
    command: 'FILIGRANAS_NEXT3_RESULTADO=$TMP/next3.json FILIGRANAS_NEXT3_RAIZ=$TMP/raiz node tests/next3_nativo.mjs  # + tauri dev --no-watch --config \'{"identifier":"com.filigranas.ide.next3prueba",...}\' por fase',
  },
];

// ---------- sonda OpenCode ACP ----------
function opencodeInitialize({ timeout }) {
  return new Promise((done) => {
    const started = Date.now();
    const cwd = mkdtempSync(join(tmpdir(), 'filigranas-opencode-acp-'));
    const child = spawn('opencode', ['acp'], { cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let buffer = '';
    let stderr = '';
    let settled = false;
    const sent = [];
    const finish = async (status, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      try { process.kill(-child.pid, 'SIGTERM'); } catch {}
      await new Promise((r) => setTimeout(r, 1500));
      let orphan = false;
      try { process.kill(-child.pid, 0); orphan = true; process.kill(-child.pid, 'SIGKILL'); } catch {}
      rmSync(cwd, { recursive: true, force: true });
      done({
        status: status === 'PASS' && orphan ? 'FAIL' : status,
        ms: Date.now() - started,
        out: sanitize(`${detail}\nmethods_sent=${JSON.stringify(sent)}\nprocess_group_alive_after_SIGTERM=${orphan}${orphan ? ' (SIGKILL enviado)' : ''}\nstderr_tail=${tail(stderr, 5)}`),
      });
    };
    const timer = setTimeout(() => finish('FAIL', `sin respuesta a initialize en ${timeout} ms`), timeout);
    child.on('error', (error) => finish(error.code === 'ENOENT' ? 'NOT_INSTALLED' : 'FAIL', String(error)));
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.on('data', (d) => {
      buffer += d;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== 1) continue;
        if (msg.error) return finish('FAIL', `initialize error: ${JSON.stringify(msg.error)}`);
        const r = msg.result ?? {};
        const ok = Number.isInteger(r.protocolVersion) && typeof r.agentCapabilities === 'object';
        const summary = {
          protocolVersion: r.protocolVersion,
          agentCapabilities: r.agentCapabilities,
          agentInfo: r.agentInfo,
          authMethods: (r.authMethods ?? []).map((m) => m.id ?? m.name),
        };
        return finish(ok ? 'PASS' : 'FAIL', `initialize result=${JSON.stringify(summary)}`);
      }
    });
    const request = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } } };
    sent.push(request.method);
    child.stdin.write(JSON.stringify(request) + '\n');
  });
}

// ---------- ejecución de un check ----------
async function execute(check, phase) {
  const base = { id: check.id, phase, group: check.group, reqs: check.reqs, title: check.title, quota: phase === 1 ? 0 : 'paid-turn' };
  const command = check.command ?? (check.cargo ? `cargo ${cargoArgs(check.cargo).join(' ')}` : check.probe ? 'opencode acp  # stdin: {"method":"initialize"} y cierre' : `${check.cmd} ${check.argv.join(' ')}`);
  if (phase === 2 && (!withPaidTurn || check.manual)) {
    return { ...base, command, status: 'NOT_EXECUTED_BY_POLICY', ms: 0, evidence: check.manual ? 'manual: requiere tauri dev con perfil aislado y aprobación expresa' : 'requiere --with-paid-turn + FILIGRANAS_PAID_TURN y aprobación expresa del usuario' };
  }
  if (check.needs && !(check.needs.startsWith('/') ? (await run('/bin/test', ['-x', check.needs])).code === 0 : await which(check.needs))) {
    return { ...base, command, status: 'NOT_INSTALLED', ms: 0, evidence: `${check.needs} no está en el sistema` };
  }
  process.stdout.write(`▶ ${check.id} … `);
  let result;
  if (check.probe) {
    const r = await check.probe(check);
    result = { status: r.status, ms: r.ms, evidence: r.out };
  } else if (check.cargo) {
    const r = await run('cargo', cargoArgs(check.cargo), { timeout: check.timeout });
    const passed = /test result: ok\. 1 passed/.test(r.out);
    result = { status: r.code === 0 && passed ? 'PASS' : 'FAIL', ms: r.ms, exitCode: r.code, evidence: tail(r.out.split('\n').filter((l) => !/^\s*(Compiling|Downloaded|Downloading|Blocking|Locking)\b/.test(l)).join('\n'), 30) };
  } else {
    const r = await run(check.cmd, check.argv, { timeout: check.timeout });
    result = { status: r.missing ? 'NOT_INSTALLED' : r.code === 0 ? 'PASS' : 'FAIL', ms: r.ms, exitCode: r.code, evidence: tail(r.out, 12) };
  }
  console.log(`${result.status} (${(result.ms / 1000).toFixed(1)} s)`);
  if (result.status === 'FAIL' && check.hint) result.diagnosis = check.hint;
  return { ...base, command, ...result };
}

// ---------- informe ----------
function markdown(report) {
  const rows = report.results.map((r) => `| \`${r.id}\` | ${r.reqs.join(', ')} | ${r.title} | **${r.status}** | ${(r.ms / 1000).toFixed(1)} s |`);
  const counts = Object.entries(report.summary).map(([k, v]) => `${k}: ${v}`).join(' · ');
  const evidence = report.results.filter((r) => r.evidence).map((r) => `### \`${r.id}\` — ${r.status}\n\n${r.diagnosis ? `Diagnóstico: ${r.diagnosis}\n\n` : ''}\`\`\`sh\n${r.command}\n\`\`\`\n\n\`\`\`text\n${r.evidence}\n\`\`\``).join('\n\n');
  const paid = fase2.map((c) => `- \`${c.id}\` (${c.title}):\n\n  \`\`\`sh\n  ${c.command ?? `cargo ${cargoArgs(c.cargo).join(' ')}`}\n  \`\`\``).join('\n');
  return `# Aceptación con proveedores reales — Fase 1 (0 cuota)

Requisitos: \`CA-01\`, \`CA-06\`, \`CA-09\`, \`RF-04\`, \`RF-06\`, \`RF-13\`, \`RF-14\` (y \`RF-18\`/\`LAR-07\` en lectura). Refs #175 #170.

Generado por \`node scripts/validacion-v41/proveedores-reales-verificar.mjs\` el ${report.generatedAt} sobre \`${report.headSha}\` (${report.host}). Resultados en bruto: [\`aceptacion-proveedores-reales.json\`](aceptacion-proveedores-reales.json).

## Política de esta ejecución

- Fase 1: ninguna llamada envía un prompt a un modelo (\`session/prompt\`, turnos o hilos). Cuota de pago gastada: **0**.
- GitHub solo en lectura: ninguna issue, PR ni release creada, editada o cerrada.
- Sin perfiles reales de Filigranas, sin credenciales personales del llavero y sin crear ni sustituir ninguna \`.app\`.
- Salidas saneadas antes de escribirse: tokens \`gh*_\`/\`github_pat_\`, \`sk-\`, \`Bearer\`, JWT, correos y la ruta personal (\`~\`).
- Estados: \`PASS\`, \`FAIL\`, \`NOT_INSTALLED\` (la herramienta no está en el sistema) y \`NOT_EXECUTED_BY_POLICY\` (Fase 2, exige aprobación).

## Resultado

${counts}

| Check | Requisitos | Qué comprueba | Estado | Tiempo |
| --- | --- | --- | --- | --- |
${rows.join('\n')}

## Fallos medidos

${report.results.filter((r) => r.status === 'FAIL').map((r) => `- \`${r.id}\`: ${r.diagnosis ?? 'ver evidencia'}`).join('\n') || 'Ninguno.'}

## Alcance y límites

- \`browser-qa-public-https\` sale a la red pública: solo un GET a \`https://example.com\` con Chromium headless, sin credenciales ni escritura remota.
- \`sbx-claude-policy-lifecycle\` crea y borra una microVM propia con \`sbx\` y ejecuta \`claude --version\` dentro (zero API quota); no usa secretos de Anthropic.
- \`agy-acp-no-mcp-autostart\` usa la sesión autenticada de \`agy\` para \`initialize\` y \`session/new\` dentro de \`sandbox-exec\`; no envía prompt.
- \`opencode-acp-initialize\` lanza \`opencode acp\` en un directorio temporal, envía solo \`initialize\`, termina el grupo de procesos y comprueba que no queda ninguno.
- No se ejecutan \`real_sbx_claude_single_paid_turn\`, \`jev::tests\` con credencial personal ni los tests de llavero (\`integrations::secrets\`, \`jev::credential\`, \`cert_tool\`).

## Fase 2 (preparada, no ejecutada)

Un turno mínimo real por proveedor. Solo tras aprobación expresa del usuario y nunca en CI:

\`\`\`sh
FILIGRANAS_PAID_TURN="AUTORIZO EL GASTO" node scripts/validacion-v41/proveedores-reales-verificar.mjs --with-paid-turn
\`\`\`

Comandos individuales:

${paid}

## Evidencias (saneadas)

${evidence}
`;
}

// ---------- main ----------
const head = (await run('git', ['rev-parse', 'HEAD'])).out.trim();
const results = [];
for (const check of fase1) if (!only || only.has(check.id)) results.push(await execute(check, 1));
for (const check of fase2) if (!only || only.has(check.id)) results.push(await execute(check, 2));
const summary = {};
for (const r of results) summary[r.status] = (summary[r.status] ?? 0) + 1;
const report = {
  schema: 'filigranas.validacion-v41.proveedores-reales/1',
  generatedAt: new Date().toISOString(),
  headSha: head,
  host: `${process.platform}-${process.arch}`,
  node: process.version,
  phase: withPaidTurn ? '1+2' : '1',
  paidQuotaSpent: withPaidTurn,
  githubMutations: 0,
  summary,
  results,
};
if (!noWrite) {
  writeFileSync(`${OUT}.json`, sanitize(JSON.stringify(report, null, 2)) + '\n');
  writeFileSync(`${OUT}.md`, sanitize(markdown(report)));
  console.log(`Escrito ${OUT}.{json,md}`);
}
console.log(JSON.stringify(summary));
process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0);
