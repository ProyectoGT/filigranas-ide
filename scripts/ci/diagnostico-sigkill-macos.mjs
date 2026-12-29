// Diagnóstico acotado en macOS tras un fallo de la suite TypeScript (#362).
// Lista de permitidos: nunca imprime texto libre de logs, rutas, entorno ni secretos.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP_CHROME = '/Applications/Google Chrome.app';
const INFO_PLIST_CHROME = `${APP_CHROME}/Contents/Info.plist`;
const MAX_TAMANO_INFORME_BYTES = 2 * 1024 * 1024;
const MAX_INFORMES = 5;
const MAX_EVENTOS_LOG = 40;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const PRESUPUESTO_TOTAL_MS = 45_000;
const VENTANA_DEFECTO_MS = 15 * 60 * 1000;
const VENTANA_MAX_MIN = 30;

const EMISORES_SISTEMA = new Set([
  'kernel', 'launchd', 'runningboardd', 'amfid', 'syspolicyd',
  'taskgated', 'ReportCrash', 'osanalyticshelper',
]);

const RE_HORA = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:\s?[+-]\d{4}|Z)?$/;
const RE_IDENT = /^[A-Za-z0-9._ -]{1,48}$/;
const RE_NAMESPACE = /^[A-Z][A-Z0-9_]{1,31}$/;
const RE_ENTERO = /^(?:\d{1,10}|0x[0-9a-fA-F]{1,16})$/;
const RE_VERSION = /^\d+(?:\.\d+){1,4}$/;
const RE_SIG = /\b(SIG[A-Z0-9]{1,12})\b/;
const RE_EXC = /\b(EXC_[A-Z_]{1,24})\b/;
const RE_LOG_COMPACT = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+)\s+[A-Za-z]{1,3}\s+([A-Za-z0-9._-]+)\[(\d+):[^\]]+\]\s+(.*)$/;

const ETIQUETAS = [
  ['SIGKILL', /\bsigkill\b/i],
  ['CODESIGNING', /code\s*sign|cs_kill|invalid\s*page|codesigning/i],
  ['AMFI', /\bamfi\b|\bamfid\b/i],
  ['JETSAM', /\bjetsam\b|\bmemorystatus\b/i],
  ['RUNNINGBOARD', /\brunningboardd?\b/i],
  ['TERMINATION', /\bterminat(?:ion|ed)\b/i],
  ['EXITED', /\bexited\b/i],
  ['KILLED', /\bkill(?:ed|ing)?\b/i],
  ['CHROME', /chrome|chromium/i],
  ['PRIVATE', /<private>/i],
];

const ETIQUETAS_RELEVANTES = new Set(['SIGKILL', 'CODESIGNING', 'AMFI', 'JETSAM', 'TERMINATION', 'EXITED', 'KILLED']);

export const PREDICADO_LOG = [
  '(',
  '  process IN {"kernel", "launchd", "runningboardd", "amfid", "syspolicyd", "taskgated", "ReportCrash", "osanalyticshelper"}',
  '  AND (',
  '    eventMessage CONTAINS[c] "SIGKILL" OR eventMessage CONTAINS[c] "kill"',
  '    OR eventMessage CONTAINS[c] "termination" OR eventMessage CONTAINS[c] "terminated"',
  '    OR eventMessage CONTAINS[c] "exited" OR eventMessage CONTAINS[c] "code sign"',
  '    OR eventMessage CONTAINS[c] "AMFI" OR eventMessage CONTAINS[c] "jetsam"',
  '    OR eventMessage CONTAINS[c] "memorystatus" OR eventMessage CONTAINS[c] "Chrome"',
  '  )',
  ') OR (',
  '  process CONTAINS[c] "Chrome"',
  '  AND (eventMessage CONTAINS[c] "SIGKILL" OR eventMessage CONTAINS[c] "terminated" OR eventMessage CONTAINS[c] "exited")',
  ')',
].join(' ');

const validarHora = (v) => (RE_HORA.test(String(v ?? '').trim()) ? String(v).trim() : 'desconocida');
const validarIdent = (v) => {
  const s = String(v ?? '').trim();
  return RE_IDENT.test(s) && !s.includes('..') ? s : 'desconocido';
};
const validarEntero = (v) => (RE_ENTERO.test(String(v ?? '').trim()) ? String(v).trim() : null);
const validarNamespace = (v) => (RE_NAMESPACE.test(String(v ?? '').trim()) ? String(v).trim() : 'desconocido');
const extraerSenal = (v) => String(v ?? '').match(RE_SIG)?.[1] ?? String(v ?? '').match(RE_EXC)?.[1] ?? null;

export function etiquetarTexto(texto) {
  const s = String(texto ?? '');
  return ETIQUETAS.filter(([, re]) => re.test(s)).map(([tag]) => tag);
}

export function calcularVentana(inicioIso, ahoraMs = Date.now()) {
  const inicioMs = inicioIso ? Date.parse(String(inicioIso)) : Number.NaN;
  const maxAtrasMs = VENTANA_MAX_MIN * 60 * 1000;
  let desdeMs = ahoraMs - VENTANA_DEFECTO_MS;
  if (Number.isFinite(inicioMs) && inicioMs <= ahoraMs) {
    desdeMs = Math.max(ahoraMs - maxAtrasMs, inicioMs - 30_000);
  }
  const minutosLog = Math.min(VENTANA_MAX_MIN, Math.max(1, Math.ceil((ahoraMs - desdeMs) / 60_000) + 1));
  return { desdeMs, minutosLog };
}

function parsearJsonIps(contenido) {
  const texto = String(contenido ?? '').trim();
  if (!texto) return null;
  const salto = texto.indexOf('\n');
  if (salto > 0) {
    try { return { cabecera: JSON.parse(texto.slice(0, salto)), cuerpo: JSON.parse(texto.slice(salto + 1)) }; }
    catch { /* intenta JSON único */ }
  }
  try { return { cabecera: null, cuerpo: JSON.parse(texto) }; } catch { return null; }
}

export function resumirInformeIps(contenido) {
  const parsed = parsearJsonIps(contenido);
  if (!parsed?.cuerpo) return null;
  const { cabecera, cuerpo } = parsed;

  // Informe JetsamEvent: solo si afecta a Chrome/Chromium.
  if (Array.isArray(cuerpo.processes) || cuerpo.largestProcess) {
    const procs = Array.isArray(cuerpo.processes) ? cuerpo.processes : [];
    const chromeProcs = procs.filter((p) => /chrome|chromium/i.test(String(p?.name ?? '')));
    if (chromeProcs.length === 0 && !/chrome|chromium/i.test(String(cuerpo.largestProcess ?? ''))) return null;
    const pids = chromeProcs.map((p) => validarEntero(p.pid)).filter(Boolean);
    const hora = validarHora(cuerpo.date || cabecera?.timestamp);
    return {
      linea: `hora=${hora} | tipo=JetsamEvent | namespace=JETSAM | pids=${pids.join(',') || 'desconocido'}`,
      pids,
    };
  }

  const hora = validarHora(cuerpo.captureTime || cabecera?.timestamp);
  const proceso = validarIdent(cuerpo.procName || cabecera?.app_name);
  const pid = validarEntero(cuerpo.pid);
  const exc = cuerpo.exception || {};
  const term = cuerpo.termination || {};
  const senal = extraerSenal(exc.signal) || extraerSenal(exc.type) || 'desconocida';
  const namespace = validarNamespace(term.namespace);
  const code = validarEntero(term.code);
  const byProc = term.byProc ? validarIdent(term.byProc) : null;
  const byPid = validarEntero(term.byPid);
  const tags = etiquetarTexto([term.indicator, ...(Array.isArray(term.reasons) ? term.reasons : []), exc.type].join(' '));
  const pids = [pid, byPid].filter(Boolean);

  const partes = [`hora=${hora}`, `proceso=${proceso}`];
  if (pid) partes.push(`pid=${pid}`);
  partes.push(`senal=${senal}`, `namespace=${namespace}`);
  if (code) partes.push(`code=${code}`);
  if (byProc) partes.push(`byProc=${byProc}`);
  if (byPid) partes.push(`byPid=${byPid}`);
  if (tags.length) partes.push(`motivos=${tags.join(',')}`);
  return { linea: partes.join(' | '), pids };
}

export function resumirInformeCrashTexto(contenido) {
  let hora = 'desconocida', proceso = 'desconocido', pid = null, senal = 'desconocida', namespace = 'desconocido', code = null;
  const tags = new Set();
  for (const linea of String(contenido ?? '').split(/\r?\n/)) {
    const s = linea.trim();
    if (s.startsWith('Date/Time:')) hora = validarHora(s.slice(10));
    else if (s.startsWith('Process:')) {
      const m = s.slice(8).trim().match(/^([^\[]+?)\s*\[(\d+)\]/);
      if (m) { proceso = validarIdent(m[1]); pid = validarEntero(m[2]); }
    } else if (s.startsWith('Exception Type:')) {
      senal = extraerSenal(s) || senal;
      for (const t of etiquetarTexto(s)) tags.add(t);
    } else if (s.startsWith('Termination Reason:')) {
      const mNs = s.match(/Namespace\s+([A-Z][A-Z0-9_]{1,31})/);
      const mCode = s.match(/Code\s+(0x[0-9a-fA-F]+|\d+)/);
      if (mNs) namespace = validarNamespace(mNs[1]);
      if (mCode) code = validarEntero(mCode[1]);
      for (const t of etiquetarTexto(s)) tags.add(t);
    }
  }
  if (proceso === 'desconocido' && senal === 'desconocida' && namespace === 'desconocido') return null;
  const partes = [`hora=${hora}`, `proceso=${proceso}`];
  if (pid) partes.push(`pid=${pid}`);
  partes.push(`senal=${senal}`, `namespace=${namespace}`);
  if (code) partes.push(`code=${code}`);
  if (tags.size) partes.push(`motivos=${[...tags].join(',')}`);
  return { linea: partes.join(' | '), pids: pid ? [pid] : [] };
}

export function recolectarInformes(directorios, opciones = {}) {
  const desdeMs = opciones.desdeMs ?? (Date.now() - VENTANA_DEFECTO_MS);
  const maxInformes = opciones.maxInformes ?? MAX_INFORMES;
  const candidatos = [];
  for (const dir of directorios) {
    if (!dir || !existsSync(dir)) continue;
    let entradas;
    try { entradas = readdirSync(dir); } catch { continue; }
    for (const nombre of entradas) {
      const esChrome = /(chrome|chromium)/i.test(nombre) && /\.(ips|crash)$/i.test(nombre);
      const esJetsam = /^JetsamEvent.*\.ips$/i.test(nombre);
      if (!esChrome && !esJetsam) continue;
      const ruta = join(dir, nombre);
      let info;
      try { info = statSync(ruta); } catch { continue; }
      if (!info.isFile() || info.mtimeMs < desdeMs) continue;
      candidatos.push({ nombre, ruta, mtimeMs: info.mtimeMs, size: info.size });
    }
  }
  candidatos.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const lineas = [];
  const pids = new Set();
  let omitidos = 0;
  for (const item of candidatos) {
    if (lineas.length >= maxInformes) { omitidos++; continue; }
    if (item.size > MAX_TAMANO_INFORME_BYTES) { omitidos++; continue; }
    let contenido;
    try { contenido = readFileSync(item.ruta, 'utf8'); } catch { omitidos++; continue; }
    const res = item.nombre.toLowerCase().endsWith('.ips')
      ? resumirInformeIps(contenido)
      : resumirInformeCrashTexto(contenido);
    if (!res) { omitidos++; continue; }
    lineas.push(res.linea);
    for (const p of res.pids) pids.add(p);
  }
  return { lineas, pids: [...pids], omitidos };
}

export function filtrarEventosLog(salida, pidsIniciales = [], maxEventos = MAX_EVENTOS_LOG) {
  const pids = new Set(pidsIniciales.map(String));
  const eventos = [];
  let omitidas = 0;
  for (const raw of String(salida ?? '').split(/\r?\n/)) {
    const linea = raw.trim();
    if (!linea || linea.startsWith('Timestamp ') || linea.startsWith('Filtering the log data')) continue;
    const m = linea.match(RE_LOG_COMPACT);
    if (!m) { omitidas++; continue; }
    const [, horaRaw, emisorRaw, emisorPidRaw, msg] = m;
    const emisor = validarIdent(emisorRaw);
    const emisorPid = validarEntero(emisorPidRaw);
    const tags = etiquetarTexto(msg);
    const esChrome = tags.includes('CHROME') || /chrome|chromium/i.test(emisor);
    const objPids = new Set();
    for (const re of [/\b(?:pid|proc|process)[=:\s]+(\d{1,10})\b/gi, /(?:\[|\()(\d{2,10})(?:\]|\))/g]) {
      for (const hit of msg.matchAll(re)) {
        const p = validarEntero(hit[1]);
        if (p) objPids.add(p);
      }
    }
    const mPor = msg.match(/(?:sent|reported)\s+by\s+([A-Za-z0-9._-]+)(?:\[(\d{1,10})\])?/i);
    const por = mPor ? validarIdent(mPor[1]) : null;
    const porPid = mPor?.[2] ? validarEntero(mPor[2]) : null;
    if (esChrome) {
      if (emisorPid) pids.add(emisorPid);
      for (const p of objPids) pids.add(p);
    }
    eventos.push({ hora: validarHora(horaRaw), emisor, emisorPid, objPids: [...objPids], por, porPid, tags, esChrome });
  }

  const seleccion = [];
  for (const ev of eventos) {
    const tieneTag = ev.tags.some((t) => ETIQUETAS_RELEVANTES.has(t));
    const correlacionado = [ev.emisorPid, ...ev.objPids, ev.porPid].some((p) => p && pids.has(p));
    const sistemaRelevante = EMISORES_SISTEMA.has(ev.emisor) && tieneTag;
    if (!tieneTag && !ev.esChrome) { omitidas++; continue; }
    if (!ev.esChrome && !correlacionado && !sistemaRelevante) { omitidas++; continue; }
    const partes = [`hora=${ev.hora}`, `emisor=${ev.emisor}[${ev.emisorPid || '?'}]`];
    if (ev.objPids.length) partes.push(`objetivoPid=${ev.objPids.slice(0, 4).join(',')}`);
    if (ev.por) partes.push(`por=${ev.por}${ev.porPid ? `[${ev.porPid}]` : ''}`);
    partes.push(`motivos=${ev.tags.join(',') || 'NINGUNO'}`);
    seleccion.push(partes.join(' | '));
  }
  const recortadas = Math.max(0, seleccion.length - maxEventos);
  return { lineas: seleccion.slice(-maxEventos), omitidas: omitidas + recortadas };
}

function ejecutar(binario, args, timeoutMs, deadlineMs) {
  const restante = Math.min(timeoutMs, deadlineMs - Date.now());
  if (restante <= 500) return { ok: false, estado: 'PRESUPUESTO_AGOTADO', salida: '' };
  const res = spawnSync(binario, args, {
    encoding: 'utf8',
    timeout: restante,
    killSignal: 'SIGKILL',
    maxBuffer: MAX_BUFFER_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const salida = `${res.stdout || ''}\n${res.stderr || ''}`;
  if (res.error) return { ok: false, estado: res.error.code || 'ERROR', salida };
  return { ok: res.status === 0, estado: res.signal ? `signal=${res.signal}` : `exit=${res.status}`, salida };
}

export function ejecutarDiagnosticoMacOS() {
  if (process.platform !== 'darwin') {
    console.log('[diagnostico-sigkill] omitido: solo aplica a macOS');
    return;
  }
  const deadlineMs = Date.now() + PRESUPUESTO_TOTAL_MS;
  const { desdeMs, minutosLog } = calcularVentana(process.env.FILIGRANAS_TS_TESTS_START);

  // 1. Informes de cierre y Jetsam primero (rápido y aporta PIDs para correlacionar el log).
  console.log(`\n=== [diagnostico-sigkill] 1. Informes recientes (ventana ${minutosLog}m) ===`);
  const informes = recolectarInformes(
    [join(homedir(), 'Library', 'Logs', 'DiagnosticReports'), '/Library/Logs/DiagnosticReports'],
    { desdeMs },
  );
  for (const linea of informes.lineas) console.log(`- ${linea}`);
  console.log(`resumen: mostrados=${informes.lineas.length} omitidos=${informes.omitidos}`);

  // 2. Registro unificado con --info y correlación por PID.
  console.log(`\n=== [diagnostico-sigkill] 2. Registro unificado (últimos ${minutosLog}m) ===`);
  const logRes = ejecutar('/usr/bin/log', ['show', '--style', 'compact', '--info', '--last', `${minutosLog}m`, '--predicate', PREDICADO_LOG], 18_000, deadlineMs);
  const eventos = filtrarEventosLog(logRes.salida, informes.pids);
  for (const linea of eventos.lineas) console.log(`- ${linea}`);
  console.log(`resumen: estado=${logRes.estado} mostrados=${eventos.lineas.length} omitidas=${eventos.omitidas}`);

  // 3. Versión (solo Info.plist), firma principal (sin --deep) y cuarentena (booleano).
  console.log('\n=== [diagnostico-sigkill] 3. Binario y firma ===');
  if (!existsSync(APP_CHROME)) {
    console.log('app=ausente');
  } else {
    const plist = ejecutar('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', INFO_PLIST_CHROME], 4_000, deadlineMs);
    const ver = plist.salida.trim().match(RE_VERSION)?.[0] ?? 'desconocida';
    // Verificación del paquete principal sin --deep para respetar el presupuesto de tiempo.
    const cs = ejecutar('/usr/bin/codesign', ['--verify', '--strict', APP_CHROME], 8_000, deadlineMs);
    const xa = ejecutar('/usr/bin/xattr', ['-p', 'com.apple.quarantine', APP_CHROME], 4_000, deadlineMs);
    const quarantine = xa.estado === 'ENOENT' ? 'no-disponible' : xa.ok ? 'presente' : 'ausente';
    console.log(`version=${ver} | codesign=${cs.ok ? 'valido' : cs.estado} (solo-bundle-principal) | quarantine=${quarantine}`);
  }

  // 4. Foto única de presión de memoria (porcentaje libre validado).
  console.log('\n=== [diagnostico-sigkill] 4. Presión de memoria ===');
  const mp = ejecutar('/usr/bin/memory_pressure', ['-Q'], 4_000, deadlineMs);
  const pct = mp.salida.match(/(\d{1,3})%/)?.[1] ?? 'desconocido';
  console.log(`memory_pressure=${mp.estado} | libre=${pct === 'desconocido' ? pct : `${pct}%`}`);
}

const esPrincipal = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esPrincipal) {
  try { ejecutarDiagnosticoMacOS(); } catch { console.log('[diagnostico-sigkill] error no fatal'); }
}
