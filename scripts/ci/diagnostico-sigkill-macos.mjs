// Recoge diagnostico acotado en macOS tras un fallo de la suite TypeScript (#362).
// Solo lee estado local de cierre, firma y memoria; nunca imprime entorno ni secretos.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP_CHROME = '/Applications/Google Chrome.app';
const BINARIO_CHROME = `${APP_CHROME}/Contents/MacOS/Google Chrome`;
const INFO_PLIST_CHROME = `${APP_CHROME}/Contents/Info.plist`;

const VENTANA_INFORMES_MS = 10 * 60 * 1000;
const MAX_TAMANO_INFORME_BYTES = 2 * 1024 * 1024;
const MAX_INFORMES = 5;
const MAX_LINEAS_LOG = 40;
const MAX_LINEAS_FIRMA = 10;
const MAX_LINEAS_MEMORIA = 20;
const MAX_CHARS_LINEA = 320;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const TIMEOUT_CMD_MS = 10_000;
const TIMEOUT_LOG_MS = 15_000;

const PREDICADO_LOG = [
  '(eventMessage CONTAINS[c] "Chrome" OR process CONTAINS[c] "Chrome")',
  'AND (',
  '  process IN {"kernel", "amfid", "syspolicyd", "ReportCrash", "osanalyticshelper", "launchd"}',
  '  OR eventMessage CONTAINS[c] "SIGKILL"',
  '  OR eventMessage CONTAINS[c] "kill"',
  '  OR eventMessage CONTAINS[c] "code sign"',
  '  OR eventMessage CONTAINS[c] "AMFI"',
  '  OR eventMessage CONTAINS[c] "jetsam"',
  '  OR eventMessage CONTAINS[c] "exited"',
  '  OR eventMessage CONTAINS[c] "terminated"',
  ')',
].join(' ');

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizarLinea(linea, opciones = {}) {
  let texto = String(linea ?? '');
  texto = texto
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();

  const home = opciones.home ?? homedir();
  if (home && home !== '/' && home.length > 1) {
    const reHome = new RegExp(escaparRegex(home) + '(?:[/\\\\][^\\s"\'`,;)\\]]*)?', 'g');
    texto = texto.replace(reHome, '[ruta-usuario]');
  }

  texto = texto
    .replace(/\/Users\/[^/\s"'`,;)\]]+(?:\/[^\s"'`,;)\]]*)?/g, '[ruta-usuario]')
    .replace(/(?:\/private)?\/var\/folders\/[^\s"'`,;)\]]+/g, '[ruta-temp]')
    .replace(/\b(?:https?|file):\/\/[^\s"'`,;)\]]+/gi, '[url]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[omitido]')
    .replace(
      /\b(token|secret|password|passwd|apikey|api_key|authorization|bearer|cookie|session|credential|private_key)\s*([=:])\s*(?:"[^"]*"|'[^']*'|[^\s,;)\]]+)/gi,
      '$1$2[omitido]',
    )
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|sk-[A-Za-z0-9_-]{12,})\b/g, '[omitido]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, 'Bearer [omitido]');

  if (texto.length > MAX_CHARS_LINEA) {
    texto = `${texto.slice(0, MAX_CHARS_LINEA - 1)}…`;
  }
  return texto;
}

export function limitarLineas(texto, maxLineas, opciones = {}) {
  const { desdeFinal = false, home } = opciones;
  const limpias = String(texto ?? '')
    .split(/\r?\n/)
    .map((linea) => sanitizarLinea(linea, { home }))
    .filter(Boolean);
  if (limpias.length <= maxLineas) return limpias;
  return desdeFinal ? limpias.slice(-maxLineas) : limpias.slice(0, maxLineas);
}

export function resumirInformeIps(contenido, opciones = {}) {
  const texto = String(contenido ?? '').trim();
  if (!texto) return null;

  const primerSalto = texto.indexOf('\n');
  let cabecera = null;
  let cuerpo = null;

  if (primerSalto > 0) {
    try {
      cabecera = JSON.parse(texto.slice(0, primerSalto));
      cuerpo = JSON.parse(texto.slice(primerSalto + 1));
    } catch {
      cabecera = null;
      cuerpo = null;
    }
  }
  if (!cuerpo) {
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      return null;
    }
  }

  const proceso = cuerpo.procName || cabecera?.app_name || 'desconocido';
  const fecha = cuerpo.captureTime || cabecera?.timestamp || 'desconocida';
  const exc = cuerpo.exception || {};
  const term = cuerpo.termination || {};

  const excepcion = [exc.type, exc.signal, exc.subtype].filter(Boolean).join(' / ') || 'sin-excepcion';
  const namespace = term.namespace || 'desconocido';
  const partes = [
    `namespace=${namespace}`,
  ];
  if (term.code !== undefined && term.code !== null) partes.push(`code=${term.code}`);
  if (term.indicator) partes.push(`indicator=${term.indicator}`);
  if (term.byProc) partes.push(`byProc=${term.byProc}`);
  if (Array.isArray(term.reasons) && term.reasons.length > 0) {
    partes.push(`reasons=${term.reasons.slice(0, 3).join('; ')}`);
  }
  partes.push(`excepcion=${excepcion}`, `proceso=${proceso}`, `fecha=${fecha}`);
  return sanitizarLinea(partes.join(' | '), opciones);
}

export function resumirInformeCrashTexto(contenido, opciones = {}) {
  const claves = ['Date/Time:', 'Process:', 'Exception Type:', 'Exception Codes:', 'Termination Reason:'];
  const halladas = [];
  for (const linea of String(contenido ?? '').split(/\r?\n/)) {
    const recortada = linea.trim();
    if (claves.some((clave) => recortada.startsWith(clave))) {
      halladas.push(recortada);
    }
  }
  if (halladas.length === 0) return null;
  return sanitizarLinea(halladas.join(' | '), opciones);
}

export function recolectarInformes(directorios, opciones = {}) {
  const ahoraMs = opciones.ahoraMs ?? Date.now();
  const ventanaMs = opciones.ventanaMs ?? VENTANA_INFORMES_MS;
  const maxInformes = opciones.maxInformes ?? MAX_INFORMES;
  const candidatos = [];

  for (const dir of directorios) {
    if (!dir || !existsSync(dir)) continue;
    let entradas;
    try {
      entradas = readdirSync(dir);
    } catch {
      continue;
    }
    for (const nombre of entradas) {
      if (!/(chrome|chromium)/i.test(nombre) || !/\.(ips|crash)$/i.test(nombre)) continue;
      const ruta = join(dir, nombre);
      let info;
      try {
        info = statSync(ruta);
      } catch {
        continue;
      }
      if (!info.isFile()) continue;
      if (ahoraMs - info.mtimeMs > ventanaMs) continue;
      candidatos.push({ nombre, ruta, mtimeMs: info.mtimeMs, size: info.size });
    }
  }

  candidatos.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const resultados = [];

  for (const item of candidatos.slice(0, maxInformes)) {
    const nombreSeguro = sanitizarLinea(item.nombre, opciones);
    if (item.size > MAX_TAMANO_INFORME_BYTES) {
      resultados.push(`${nombreSeguro}: omitido por tamaño (${item.size} bytes)`);
      continue;
    }
    let contenido;
    try {
      contenido = readFileSync(item.ruta, 'utf8');
    } catch {
      resultados.push(`${nombreSeguro}: no legible`);
      continue;
    }
    const resumen = item.nombre.toLowerCase().endsWith('.ips')
      ? resumirInformeIps(contenido, opciones)
      : resumirInformeCrashTexto(contenido, opciones);
    resultados.push(`${nombreSeguro}: ${resumen || 'sin campos de terminación reconocibles'}`);
  }

  return resultados;
}

function ejecutar(binario, args, opciones = {}) {
  const timeout = opciones.timeoutMs ?? TIMEOUT_CMD_MS;
  const res = spawnSync(binario, args, {
    encoding: 'utf8',
    timeout,
    maxBuffer: MAX_BUFFER_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const salida = `${res.stdout || ''}\n${res.stderr || ''}`;
  if (res.error) {
    return {
      ok: false,
      estado: res.error.code || 'ERROR',
      salida,
    };
  }
  return {
    ok: res.status === 0,
    estado: res.signal ? `signal=${res.signal}` : `exit=${res.status}`,
    salida,
  };
}

function imprimirSeccion(titulo) {
  console.log(`\n=== [diagnostico-sigkill] ${titulo} ===`);
}

function seccionBinarioYFirma() {
  imprimirSeccion('1. Binario y firma');
  if (!existsSync(APP_CHROME)) {
    console.log('Google Chrome.app no encontrado en /Applications');
    return;
  }

  if (existsSync(BINARIO_CHROME)) {
    const ver = ejecutar(BINARIO_CHROME, ['--version'], { timeoutMs: 5_000 });
    const lineas = limitarLineas(ver.salida, 3);
    console.log(`version (--version, ${ver.estado}): ${lineas.join(' | ') || '(sin salida)'}`);
  } else {
    console.log('binario principal de Google Chrome no encontrado');
  }

  if (existsSync(INFO_PLIST_CHROME)) {
    const plist = ejecutar('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', INFO_PLIST_CHROME], {
      timeoutMs: 5_000,
    });
    const lineas = limitarLineas(plist.salida, 2);
    console.log(`version (Info.plist, ${plist.estado}): ${lineas.join(' | ') || '(sin salida)'}`);
  }

  const verify = ejecutar('/usr/bin/codesign', ['--verify', '--strict', '--verbose=2', APP_CHROME], {
    timeoutMs: TIMEOUT_CMD_MS,
  });
  console.log(`codesign --verify (${verify.estado}):`);
  for (const linea of limitarLineas(verify.salida, MAX_LINEAS_FIRMA)) {
    console.log(`  ${linea}`);
  }

  const infoFirma = ejecutar('/usr/bin/codesign', ['-dv', APP_CHROME], { timeoutMs: 5_000 });
  const camposFirma = limitarLineas(infoFirma.salida, 30).filter((linea) =>
    /^(Identifier|Format|CodeDirectory|Signature|Authority|TeamIdentifier|Timestamp|Sealed Resources)/i.test(linea),
  );
  console.log(`codesign -dv (${infoFirma.estado}):`);
  for (const linea of camposFirma.slice(0, MAX_LINEAS_FIRMA)) {
    console.log(`  ${linea}`);
  }

  const xattr = ejecutar('/usr/bin/xattr', ['-p', 'com.apple.quarantine', APP_CHROME], { timeoutMs: 5_000 });
  if (xattr.estado === 'ENOENT') {
    console.log('quarantine: xattr no disponible');
  } else if (xattr.ok) {
    console.log('quarantine: presente');
  } else {
    console.log('quarantine: ausente');
  }
}

function seccionInformes() {
  imprimirSeccion('2. Informes recientes de cierre de Chrome');
  const dirs = [
    join(homedir(), 'Library', 'Logs', 'DiagnosticReports'),
    '/Library/Logs/DiagnosticReports',
  ];
  const informes = recolectarInformes(dirs);
  if (informes.length === 0) {
    console.log('sin informes recientes de Chrome en DiagnosticReports (últimos 10 min)');
    return;
  }
  for (const linea of informes) {
    console.log(`- ${linea}`);
  }
}

function seccionRegistroUnificado() {
  imprimirSeccion('3. Registro unificado (últimos 5m, terminación de Chrome)');
  const res = ejecutar(
    '/usr/bin/log',
    ['show', '--style', 'compact', '--last', '5m', '--predicate', PREDICADO_LOG],
    { timeoutMs: TIMEOUT_LOG_MS },
  );
  if (res.estado === 'ENOENT') {
    console.log('log no disponible');
    return;
  }
  const lineas = limitarLineas(res.salida, MAX_LINEAS_LOG + 1, { desdeFinal: true }).filter(
    (linea) => !linea.startsWith('Timestamp ') && !linea.startsWith('Filtering the log data'),
  );
  console.log(`log show (${res.estado}, ${lineas.length} líneas mostradas):`);
  if (lineas.length === 0) {
    console.log('  (sin coincidencias)');
    return;
  }
  for (const linea of lineas.slice(-MAX_LINEAS_LOG)) {
    console.log(`  ${linea}`);
  }
}

function seccionMemoria() {
  imprimirSeccion('4. Presión de memoria');
  const mp = ejecutar('/usr/bin/memory_pressure', ['-Q'], { timeoutMs: 5_000 });
  console.log(`memory_pressure -Q (${mp.estado}):`);
  for (const linea of limitarLineas(mp.salida, 10)) {
    console.log(`  ${linea}`);
  }

  const vm = ejecutar('/usr/bin/vm_stat', [], { timeoutMs: 5_000 });
  console.log(`vm_stat (${vm.estado}):`);
  for (const linea of limitarLineas(vm.salida, MAX_LINEAS_MEMORIA)) {
    console.log(`  ${linea}`);
  }
}

export function ejecutarDiagnosticoMacOS() {
  if (process.platform !== 'darwin') {
    console.log('[diagnostico-sigkill] omitido: solo aplica a macOS');
    return;
  }
  seccionBinarioYFirma();
  seccionInformes();
  seccionRegistroUnificado();
  seccionMemoria();
}

const esPrincipal = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esPrincipal) {
  try {
    ejecutarDiagnosticoMacOS();
  } catch (error) {
    console.log(`[diagnostico-sigkill] error no fatal: ${sanitizarLinea(error?.message || String(error))}`);
  }
}
