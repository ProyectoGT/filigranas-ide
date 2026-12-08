// Ensayos reales de H4. Uso: node scripts/h4/ensayo.mjs <orden>. Guía: docs/transformacion/h4/ENSAYOS.md
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

const repo = path.resolve(import.meta.dirname, '../..');
const win = process.platform === 'win32';
const [orden, ...args] = process.argv.slice(2);
// En CI conserva el perfil de compilación de los demás pasos para reutilizar su caché.
const env = process.env.CI ? process.env : { ...process.env, CARGO_INCREMENTAL: '0', CARGO_PROFILE_DEV_DEBUG: '0', CARGO_PROFILE_TEST_DEBUG: '0' };
const salir = (texto) => { console.error(texto); process.exit(1); };
const run = (cmd, argv, extra = {}) => spawnSync(cmd, argv, { cwd: repo, env, stdio: 'inherit', ...extra }).status ?? 1;
const temporal = (nombre, datos) => {
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'filigranas-cert-')), nombre);
  fs.writeFileSync(archivo, JSON.stringify(datos));
  return archivo;
};

// Siempre `tauri dev`: el resto de órdenes reutilizan ese mismo binario.
const app = (...argv) => {
  const conf = temporal('cert.conf.json', {
    identifier: 'com.filigranas.ide.cert',
    productName: 'Filigranas ensayo',
    build: { devUrl: 'http://localhost:1462', beforeDevCommand: 'pnpm exec vite --port 1462 --strictPort' },
  });
  const cli = path.join(repo, 'node_modules/@tauri-apps/cli/tauri.js');
  return run(process.execPath, [cli, 'dev', '--no-watch', '--features', 'cert-tool', '--config', conf, '--', '--', ...argv]);
};
const herramienta = (...argv) => {
  const bin = path.join(repo, 'src-tauri/target/debug', win ? 'filigranas.exe' : 'filigranas');
  if (!fs.existsSync(bin)) salir('Ejecuta antes: node scripts/h4/ensayo.mjs preparar');
  return run(bin, argv);
};
const prueba = (nombre, extra = {}) => run('cargo', ['test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--lib', ...(nombre.startsWith('cert_tool') ? ['--features', 'cert-tool'] : []), nombre, '--', '--exact', '--ignored', '--nocapture'], { env: { ...env, ...extra } });

const ordenes = {
  preparar: () => app('preparar'),
  dokploy: () => herramienta('dokploy', ...args),
  cloudflare: () => herramienta('cloudflare', ...args),
  borrar: () => herramienta('borrar'),
  abrir: () => app(),
  // Autoprueba con tokens sintéticos; limpia siempre.
  'probar-tokens': () => app('preparar') || (prueba('cert_tool::tests::hidden_tokens_reach_only_the_os_vault') + herramienta('borrar')),
  sonda: () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'filigranas-sonda-')));
    const project = path.join(root, 'demo');
    fs.mkdirSync(project);
    return app('guion', path.join(repo, 'scripts/h4/sonda-studio.js'), temporal('config.json', { root, project }));
  },
  'remote-host': () => prueba('remote_tests::lan_host', { FILIGRANAS_LAN_BIND: args[0] ?? 'lan' }),
  'remote-cliente': () => prueba('remote_tests::lan_client'),
  // Gasta cuota: exige escribir la frase en un terminal. Nunca en CI.
  'turno-sbx': async () => {
    if (!process.stdin.isTTY || process.env.CI) salir('Solo en un terminal interactivo.');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const frase = await rl.question('Hará 1 turno real con Claude (tope 0,05 USD). Escribe AUTORIZO EL GASTO para seguir: ');
    rl.close();
    if (frase !== 'AUTORIZO EL GASTO') salir('Cancelado; no se ha gastado nada.');
    return prueba('sandbox::tests::real_sbx_claude_single_paid_turn', { FILIGRANAS_PAID_TURN: frase });
  },
  recorrido: () => {
    if (!args[0]) salir('Falta config.json (plantilla en ENSAYOS.md).');
    const c = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    const claves = ['root', 'project', 'workspaceId', 'repo', 'pr', 'headSha', 'previousSha', 'rollbackId', 'dokployLinkId', 'connectionId', 'zoneId', 'recordType', 'recordName', 'beforeValue', 'afterValue'];
    const faltan = claves.filter((k) => !c[k]);
    if (faltan.length) salir(`Falta en la configuración: ${faltan.join(', ')}`);
    if (c.repo.toLowerCase().endsWith('/filigranas-ide')) salir('Usa un repositorio de ensayo, no el de Filigranas.');
    const gh = spawnSync('gh', ['pr', 'view', String(c.pr), '--repo', c.repo, '--json', 'headRefOid,state,statusCheckRollup'], { encoding: 'utf8' });
    if (gh.status !== 0) salir('No se pudo leer la PR con gh.');
    const pr = JSON.parse(gh.stdout);
    const checks = pr.statusCheckRollup ?? [];
    const verde = checks.length > 0 && checks.every((x) => ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(x.conclusion || x.state));
    if (pr.state !== 'OPEN' || pr.headRefOid !== c.headSha || !verde) salir('La PR debe estar abierta, en ese commit exacto y con la CI en verde.');
    return app('guion', path.join(repo, 'scripts/h4/recorrido.js'), temporal('config.json', { ...c, ciSha: pr.headRefOid }));
  },
};
if (!Object.hasOwn(ordenes, orden ?? '')) salir(`Órdenes: ${Object.keys(ordenes).join(', ')}`);
process.exit(await ordenes[orden]());
