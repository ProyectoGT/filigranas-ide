// Diagnóstico acotado en macOS tras un fallo de la suite TypeScript (#362).
// Toda salida estructurada pasa por formatearRegistro con listas cerradas.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const NOMBRES_CHROME = ['Google Chrome', 'Google Chrome for Testing'];
const MAX_TAMANO_INFORME_BYTES = 2 * 1024 * 1024;
const MAX_INFORMES = 5;
const MAX_EVENTOS_LOG = 40;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const PRESUPUESTO_TOTAL_MS = 45_000;
const VENTANA_DEFECTO_MIN = 15;
const VENTANA_MAX_MIN = 30;

const PROCESOS_PERMITIDOS = new Map([
  ...NOMBRES_CHROME.flatMap((nombre) => ['', ' Helper', ' Helper (Renderer)', ' Helper (GPU)', ' Helper (Plugin)']
    .map((sufijo) => nombre + sufijo)),
  'Chromium', 'Microsoft Edge',
  'kernel', 'kernel_task', 'launchd', 'runningboardd', 'amfid', 'syspolicyd',
  'taskgated', 'ReportCrash', 'osanalyticshelper', 'jetsam', 'memorystatus',
  'killall', 'kill', 'pkill', 'node', 'bash', 'zsh', 'sh', 'GoogleUpdater', 'ksagent', 'Keystone',
].map((p) => [p.toLowerCase(), p]));
const EMISORES_SISTEMA = new Set(['kernel', 'launchd', 'runningboardd', 'amfid', 'syspolicyd', 'taskgated', 'ReportCrash', 'osanalyticshelper']);
const NAMESPACES_PERMITIDOS = new Set(['SIGNAL', 'CODESIGNING', 'JETSAM', 'GUARD', 'RUNNINGBOARD', 'DYLD', 'LIBSYSTEM', 'FRONTBOARD', 'SPRINGBOARD', 'SANDBOX', 'ENDPOINTSECURITY', 'AMFI']);
const SENALES_PERMITIDAS = new Set(['SIGKILL', 'SIGTERM', 'SIGABRT', 'SIGSEGV', 'SIGBUS', 'SIGILL', 'SIGTRAP', 'SIGSYS', 'SIGPIPE', 'SIGINT', 'SIGHUP', 'EXC_BAD_ACCESS', 'EXC_CRASH', 'EXC_GUARD', 'EXC_RESOURCE', 'EXC_CORPSE_NOTIFY']);
const TIPOS_PERMITIDOS = new Set(['JetsamEvent']);

const RECHAZOS_FIRMA = ['AppleMobileFileIntegrityError', 'GK process assessment failed'];
const RUIDO_ESTADO = ['ignoring jetsam update', 'is not runningboard jetsam managed', 'rbsstatecaptureset'];
const RUIDO_CICLO = ['codesigninghelper', 'automatictermination'];
const RE_TERMINACION = /\b(?:sigkill|kill(?:ed|ing)?|terminat(?:ion|ed)|exited)\b/i;
const RE_FALLO_EXPLICITO = /\b(?:sigkill|killed|exited|terminated|termination (?:reported|reason)|invalid|denied|rejected|failed|cs_kill|AppleMobileFileIntegrityError)\b/i;
// log show filtra por el mensaje de launchd antes de añadir el descriptor del servicio en compact.
const RE_SIGKILL_INDEXACION = /^(?:\[(?:[^/\]\r\n]+\/){2}com\.apple\.mdworker(?:\.[\w.-]+)? +\[\d+\]:\] )?exited due to SIGKILL \| sent by mds\[\d+\], ran for [0-9][\da-z.]*$/i;

const ETIQUETAS = [
  ['SIGKILL', /\bsigkill\b/i], ['CODESIGNING', /code\s*sign|cs_kill|invalid\s*page|AppleMobileFileIntegrityError|GK process assessment failed/i],
  ['AMFI', /\bamfid?\b|AppleMobileFileIntegrityError/i], ['JETSAM', /\bjetsam\b|\bmemorystatus\b/i],
  ['RUNNINGBOARD', /\brunningboardd?\b/i], ['TERMINATION', /\bterminat(?:ion|ed)\b/i],
  ['EXITED', /\bexited\b/i], ['KILLED', /\bkill(?:ed|ing)?\b/i],
  ['CHROME', /chrome|chromium/i], ['PRIVATE', /<private>/i],
];
const ETIQUETAS_PERMITIDAS = new Set(ETIQUETAS.map(([t]) => t));
const ETIQUETAS_CRITICAS = new Set(['SIGKILL', 'CODESIGNING', 'AMFI', 'JETSAM']);
const ETIQUETAS_RELEVANTES = new Set([...ETIQUETAS_CRITICAS, 'TERMINATION', 'EXITED', 'KILLED']);

const RE_HORA = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?: ?[+-]\d{4}|Z)?$/;
const RE_ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const RE_ENTERO = /^(?:\d{1,10}|0x[0-9a-fA-F]{1,16})$/;
const RE_VERSION = /^\d+(?:\.\d+){1,4}$/;
const RE_SIG = /\b(SIG[A-Z0-9]{1,12})\b/;
const RE_EXC = /\b(EXC_[A-Z_]{1,24})\b/;
const RE_LOG_COMPACT = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{1,6}) +[A-Za-z]{1,3} +([^[\r\n]+?)\[(\d+):[^\]]+\] +(.*)$/;
const RE_POR = /(?:sent|reported)\s+by\s+([^[\r\n|()]+?)(?:\[(\d{1,10})\])?(?=\s*(?:\||$|\(|,))/i;

function contieneAlguno(campo, terminos) {
  return `(${terminos.map((termino) => `${campo} CONTAINS[c] "${termino}"`).join(' OR ')})`;
}

// En los descriptores con :PID], el UID puede ir dentro de <...> o justo después.
const PATRONES_PID = [
  /\b(?:pid|proc|process)[=:\s]+#\b/,
  /\[pid\/#(?=[/\]])/,
  /\[(?:app|osservice|anon|daemon|xpcservice)<[^\[\]\r\n]*>(?:\(\d{1,10}\))?:#\]/,
  /\[(?:app|osservice|anon|daemon|xpcservice)<[^\[\]\r\n]*>\(#\)\]/,
  /\b[\w.-]+\[#\]/,
  /(?:^|\s)\[#\](?!:\])/,
];
const RE_PID_LOG = new RegExp(PATRONES_PID.map((re) => re.source.replace('#', '([1-9]\\d{0,9})')).join('|'), 'gi');

function mensajeCoincide(re) {
  return `eventMessage MATCHES[c] ${JSON.stringify(re)}`;
}

export function predicadoLog(pidsInformes = []) {
  const chrome = ['Chrome', 'Chromium'];
  const procesos = `process IN {${[...EMISORES_SISTEMA].map((p) => `"${p}"`).join(', ')}}`;
  const procesoChrome = contieneAlguno('process', chrome);
  const fallosSistema = contieneAlguno('eventMessage', ['code sign', 'codesigning', 'cs_kill', 'invalid page', 'AMFI', 'jetsam', 'memorystatus', ...RECHAZOS_FIRMA]);
  const fallos = mensajeCoincide(`(?s).*${RE_TERMINACION.source}.*`);
  const objetivos = [contieneAlguno('eventMessage', chrome)];
  const pids = [...new Set(pidsInformes.map(String))]
    .filter((pid) => /^[1-9]\d{0,9}$/.test(pid) && pid !== '1')
    .slice(0, MAX_EVENTOS_LOG);
  if (pids.length) {
    const pid = `(?:${pids.join('|')})`;
    const patron = PATRONES_PID.map((re) => re.source.replace('#', pid)).join('|');
    objetivos.push(mensajeCoincide(`(?s).*(?:${patron}).*`));
  }
  const falloConObjetivo = `(${fallos} AND (${objetivos.join(' OR ')}))`;
  const arranque = '(process == "launchd" AND eventMessage CONTAINS[c] "spawned with pid")';
  const candidatos = `(${procesos} AND (${fallosSistema} OR eventMessage CONTAINS[c] "SIGKILL" OR ${falloConObjetivo} OR ${arranque}))`
    + ` OR (${procesoChrome} AND (${fallos} OR ${fallosSistema}))`;
  // Conserva SIGKILL sin nombre ni informe. Excluye solo la salida conocida del worker de Spotlight.
  const ruidoIndexacion = `(process == "launchd" AND ${mensajeCoincide(RE_SIGKILL_INDEXACION.source)})`;
  const ruidoCiclo = `(${contieneAlguno('eventMessage', RUIDO_CICLO)} AND NOT (${mensajeCoincide(`(?s).*${RE_FALLO_EXPLICITO.source}.*`)}))`;
  return `(${candidatos}) AND type != "stateEvent" AND NOT (${contieneAlguno('eventMessage', RUIDO_ESTADO)} OR ${ruidoIndexacion} OR ${ruidoCiclo})`;
}

const canonHora = (v) => {
  const s = String(v ?? '').trim();
  return !s.includes('\n') && !s.includes('\r') && RE_HORA.test(s) ? s : 'otro';
};
const canonProceso = (v) => PROCESOS_PERMITIDOS.get(String(v ?? '').trim().toLowerCase()) ?? 'otro';
const canonNamespace = (v) => (NAMESPACES_PERMITIDOS.has(String(v ?? '').trim().toUpperCase()) ? String(v).trim().toUpperCase() : 'otro');
const canonSenal = (v) => {
  const s = String(v ?? '');
  const cand = s.match(RE_SIG)?.[1] ?? s.match(RE_EXC)?.[1] ?? s.trim();
  return SENALES_PERMITIDAS.has(cand) ? cand : 'otro';
};
const canonEntero = (v) => (RE_ENTERO.test(String(v ?? '').trim()) ? String(v).trim() : null);

export const etiquetarTexto = (texto) => ETIQUETAS.filter(([, re]) => re.test(String(texto ?? ''))).map(([t]) => t);

// Única puerta de salida para registros estructurados (informes y log).
export function formatearRegistro(c) {
  const p = [];
  if (c.hora !== undefined) p.push(`hora=${canonHora(c.hora)}`);
  if (c.tipo !== undefined) p.push(`tipo=${TIPOS_PERMITIDOS.has(c.tipo) ? c.tipo : 'otro'}`);
  if (c.proceso !== undefined) p.push(`proceso=${canonProceso(c.proceso)}`);
  if (c.emisor !== undefined) { const ep = canonEntero(c.emisorPid); p.push(`emisor=${canonProceso(c.emisor)}${ep ? `[${ep}]` : ''}`); }
  if (c.pid !== undefined) { const n = canonEntero(c.pid); if (n) p.push(`pid=${n}`); }
  if (Array.isArray(c.pids)) p.push(`pids=${c.pids.map(canonEntero).filter(Boolean).slice(0, 6).join(',') || 'otro'}`);
  if (Array.isArray(c.objetivoPids)) { const l = c.objetivoPids.map(canonEntero).filter(Boolean).slice(0, 4); if (l.length) p.push(`objetivoPid=${l.join(',')}`); }
  if (c.senal !== undefined) p.push(`senal=${canonSenal(c.senal)}`);
  if (c.namespace !== undefined) p.push(`namespace=${canonNamespace(c.namespace)}`);
  if (c.code !== undefined) { const n = canonEntero(c.code); if (n) p.push(`code=${n}`); }
  if (c.byProc !== undefined) p.push(`byProc=${canonProceso(c.byProc)}`);
  if (c.byPid !== undefined) { const n = canonEntero(c.byPid); if (n) p.push(`byPid=${n}`); }
  if (c.por !== undefined) { const pp = canonEntero(c.porPid); p.push(`por=${canonProceso(c.por)}${pp ? `[${pp}]` : ''}`); }
  if (Array.isArray(c.motivos)) { const t = [...new Set(c.motivos.filter((x) => ETIQUETAS_PERMITIDAS.has(x)))]; if (t.length) p.push(`motivos=${t.join(',')}`); }
  return p.join(' | ');
}

export function calcularVentana(inicioIso, ahoraMs = Date.now()) {
  const s = String(inicioIso ?? '').trim();
  let minutosLog = VENTANA_DEFECTO_MIN;
  if (RE_ISO_UTC.test(s)) {
    const inicioMs = Date.parse(s);
    if (Number.isFinite(inicioMs) && inicioMs <= ahoraMs) {
      minutosLog = Math.min(VENTANA_MAX_MIN, Math.max(1, Math.ceil((ahoraMs - inicioMs + 30_000) / 60_000)));
    }
  }
  return { desdeMs: ahoraMs - minutosLog * 60_000, minutosLog };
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
  if (Array.isArray(cuerpo.processes) || cuerpo.largestProcess) {
    const procs = Array.isArray(cuerpo.processes) ? cuerpo.processes : [];
    const chromeProcs = procs.filter((p) => /chrome|chromium/i.test(String(p?.name ?? '')));
    if (!chromeProcs.length && !/chrome|chromium/i.test(String(cuerpo.largestProcess ?? ''))) return null;
    const pids = chromeProcs.map((p) => canonEntero(p.pid)).filter(Boolean);
    return { linea: formatearRegistro({ hora: cuerpo.date || cabecera?.timestamp, tipo: 'JetsamEvent', namespace: 'JETSAM', pids }), pids };
  }
  const exc = cuerpo.exception || {};
  const term = cuerpo.termination || {};
  const pid = canonEntero(cuerpo.pid);
  const byPid = canonEntero(term.byPid);
  const motivos = etiquetarTexto([term.indicator, ...(Array.isArray(term.reasons) ? term.reasons : []), exc.type].join(' '));
  return {
    linea: formatearRegistro({
      hora: cuerpo.captureTime || cabecera?.timestamp, proceso: cuerpo.procName || cabecera?.app_name,
      pid, senal: exc.signal || exc.type, namespace: term.namespace, code: term.code,
      byProc: term.byProc, byPid, motivos,
    }),
    pids: pid ? [pid] : [],
  };
}

export function resumirInformeCrashTexto(contenido) {
  let hora, proceso, pid = null, senal, namespace, code = null;
  const motivos = new Set();
  for (const raw of String(contenido ?? '').split(/\r?\n/)) {
    const s = raw.trim();
    if (s.startsWith('Date/Time:')) hora = s.slice(10);
    else if (s.startsWith('Process:')) { const m = s.slice(8).trim().match(/^([^\[]+?)\s*\[(\d+)\]/); if (m) { proceso = m[1]; pid = canonEntero(m[2]); } }
    else if (s.startsWith('Exception Type:')) { senal = s; etiquetarTexto(s).forEach((t) => motivos.add(t)); }
    else if (s.startsWith('Termination Reason:')) {
      namespace = s.match(/Namespace\s+([A-Za-z0-9_]+)/)?.[1] ?? namespace;
      code = s.match(/Code\s+(0x[0-9a-fA-F]+|\d+)/)?.[1] ?? code;
      etiquetarTexto(s).forEach((t) => motivos.add(t));
    }
  }
  if (!proceso && !senal && !namespace) return null;
  return { linea: formatearRegistro({ hora, proceso, pid, senal, namespace, code, motivos: [...motivos] }), pids: pid ? [pid] : [] };
}

export function recolectarInformes(directorios, opciones = {}) {
  const desdeMs = opciones.desdeMs ?? (Date.now() - VENTANA_DEFECTO_MIN * 60_000);
  const maxInformes = opciones.maxInformes ?? MAX_INFORMES;
  const deadlineMs = opciones.deadlineMs ?? Number.POSITIVE_INFINITY;
  const candidatos = [];
  for (const dir of directorios) {
    if (Date.now() >= deadlineMs || !dir || !existsSync(dir)) continue;
    let entradas;
    try { entradas = readdirSync(dir); } catch { continue; }
    for (const nombre of entradas) {
      if (Date.now() >= deadlineMs) break;
      if (!(/(chrome|chromium)/i.test(nombre) && /\.(ips|crash)$/i.test(nombre)) && !/^JetsamEvent.*\.ips$/i.test(nombre)) continue;
      const ruta = join(dir, nombre);
      let info;
      try { info = statSync(ruta); } catch { continue; }
      if (!info.isFile() || info.mtimeMs < desdeMs) continue;
      candidatos.push({ nombre, ruta, mtimeMs: info.mtimeMs, size: info.size });
    }
  }
  candidatos.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const lineas = [], pids = new Set();
  let omitidos = 0;
  for (const item of candidatos) {
    if (Date.now() >= deadlineMs || lineas.length >= maxInformes || item.size > MAX_TAMANO_INFORME_BYTES) { omitidos++; continue; }
    let contenido;
    try { contenido = readFileSync(item.ruta, 'utf8'); } catch { omitidos++; continue; }
    const res = item.nombre.toLowerCase().endsWith('.ips') ? resumirInformeIps(contenido) : resumirInformeCrashTexto(contenido);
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
    const [, hora, emisorRaw, emisorPidRaw, msg] = m;
    const emisor = canonProceso(emisorRaw);
    const texto = msg.toLowerCase();
    if (RUIDO_ESTADO.some((frase) => texto.includes(frase))
      || (emisor === 'launchd' && RE_SIGKILL_INDEXACION.test(msg))
      || (RUIDO_CICLO.some((frase) => texto.includes(frase)) && !RE_FALLO_EXPLICITO.test(msg))) {
      omitidas++;
      continue;
    }
    const emisorPid = canonEntero(emisorPidRaw);
    const tags = etiquetarTexto(msg);
    const emisorChrome = /chrome|chromium/i.test(emisorRaw);
    const mPor = msg.match(RE_POR);
    const por = mPor ? mPor[1].trim() : undefined;
    const porPid = mPor?.[2] ? canonEntero(mPor[2]) : null;
    const msgVictima = mPor ? msg.replace(mPor[0], ' ') : msg;
    const esChrome = emisorChrome || /chrome|chromium/i.test(msgVictima);
    const objPids = new Set();
    for (const hit of msgVictima.matchAll(RE_PID_LOG)) {
      const p = hit.slice(1).find(Boolean);
      if (p && p !== porPid) objPids.add(p);
    }
    if (emisorChrome && emisorPid) pids.add(emisorPid);
    if (esChrome) for (const p of objPids) pids.add(p);
    eventos.push({ idx: eventos.length, hora, emisor, emisorPid, objPids: [...objPids], por, porPid, tags, esChrome });
  }
  const candidatos = [];
  for (const ev of eventos) {
    const tieneTag = ev.tags.some((t) => ETIQUETAS_RELEVANTES.has(t));
    const esSigkill = ev.tags.includes('SIGKILL');
    const esCritico = ev.tags.some((t) => ETIQUETAS_CRITICAS.has(t));
    const esSistema = EMISORES_SISTEMA.has(ev.emisor);
    const correlacionado = ev.objPids.some((p) => pids.has(p)) || (!esSistema && pids.has(ev.emisorPid));
    const vinculado = ev.esChrome || correlacionado;
    if ((!tieneTag && !ev.esChrome) || (!vinculado && !esSistema)) { omitidas++; continue; }
    let prioridad = 0;
    if (vinculado && tieneTag) prioridad = esSigkill ? 5 : esCritico ? 4 : 3;
    else if (esSigkill) prioridad = 2;
    else if (esCritico) prioridad = 1;
    candidatos.push({
      idx: ev.idx,
      prioridad,
      linea: formatearRegistro({ hora: ev.hora, emisor: ev.emisor, emisorPid: ev.emisorPid, objetivoPids: ev.objPids, por: ev.por, porPid: ev.porPid, motivos: ev.tags }),
    });
  }
  candidatos.sort((a, b) => (b.prioridad - a.prioridad) || (b.idx - a.idx));
  const elegidos = candidatos.slice(0, maxEventos).sort((a, b) => a.idx - b.idx);
  return { lineas: elegidos.map((e) => e.linea), omitidas: omitidas + Math.max(0, candidatos.length - elegidos.length) };
}

function ejecutar(binario, args, timeoutMs, deadlineMs) {
  const restante = Math.min(timeoutMs, deadlineMs - Date.now());
  if (restante <= 500) return { ok: false, estado: 'PRESUPUESTO_AGOTADO', salida: '' };
  const res = spawnSync(binario, args, { encoding: 'utf8', timeout: restante, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER_BYTES, stdio: ['ignore', 'pipe', 'pipe'] });
  const salida = `${res.stdout || ''}\n${res.stderr || ''}`;
  if (res.error) return { ok: false, estado: res.error.code || 'ERROR', salida };
  return { ok: res.status === 0, estado: res.signal ? `signal=${res.signal}` : `exit=${res.status}`, salida };
}

export function verificarBundlesChrome(deadlineMs, existe = existsSync, comando = ejecutar) {
  const bundles = NOMBRES_CHROME.map((nombre) => {
    const ruta = `/Applications/${nombre}.app`;
    return { nombre, ruta, presente: existe(ruta) };
  });
  // Reparte los 16 s de este apartado entre los bundles instalados.
  const divisor = bundles.filter(({ presente }) => presente).length || 1;
  return bundles.map(({ nombre, ruta, presente }) => {
    const bundle = `bundle=${nombre}`;
    if (!presente) return `${bundle} | app=ausente`;
    const plist = comando('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', `${ruta}/Contents/Info.plist`], 4_000 / divisor, deadlineMs);
    const ver = plist.salida.trim().match(RE_VERSION)?.[0] ?? 'otro';
    // Solo paquete principal (sin --deep) para respetar el presupuesto de tiempo.
    const cs = comando('/usr/bin/codesign', ['--verify', '--strict', ruta], 8_000 / divisor, deadlineMs);
    const xa = comando('/usr/bin/xattr', ['-p', 'com.apple.quarantine', ruta], 4_000 / divisor, deadlineMs);
    const quarantine = xa.estado === 'ENOENT' ? 'no-disponible' : xa.ok ? 'presente' : 'ausente';
    return `${bundle} | version=${ver} | codesign=${cs.ok ? 'valido' : cs.estado} (solo-bundle-principal) | quarantine=${quarantine}`;
  });
}

export function ejecutarDiagnosticoMacOS() {
  if (process.platform !== 'darwin') { console.log('[diagnostico-sigkill] omitido: solo aplica a macOS'); return; }
  const deadlineMs = Date.now() + PRESUPUESTO_TOTAL_MS;
  const { desdeMs, minutosLog } = calcularVentana(process.env.FILIGRANAS_TS_TESTS_START);

  console.log(`\n=== [diagnostico-sigkill] 1. Informes recientes (ventana ${minutosLog}m) ===`);
  const informes = recolectarInformes([join(homedir(), 'Library', 'Logs', 'DiagnosticReports'), '/Library/Logs/DiagnosticReports'], { desdeMs, deadlineMs });
  for (const linea of informes.lineas) console.log(`- ${linea}`);
  console.log(`resumen: mostrados=${informes.lineas.length} omitidos=${informes.omitidos}`);

  console.log(`\n=== [diagnostico-sigkill] 2. Registro unificado (últimos ${minutosLog}m) ===`);
  const logRes = ejecutar('/usr/bin/log', ['show', '--style', 'compact', '--info', '--last', `${minutosLog}m`, '--predicate', predicadoLog(informes.pids)], 18_000, deadlineMs);
  const eventos = filtrarEventosLog(logRes.salida, informes.pids);
  for (const linea of eventos.lineas) console.log(`- ${linea}`);
  console.log(`resumen: estado=${logRes.estado} mostrados=${eventos.lineas.length} omitidas=${eventos.omitidas}`);

  console.log('\n=== [diagnostico-sigkill] 3. Binario y firma ===');
  for (const bundle of verificarBundlesChrome(deadlineMs)) console.log(bundle);

  console.log('\n=== [diagnostico-sigkill] 4. Presión de memoria ===');
  const mp = ejecutar('/usr/bin/memory_pressure', ['-Q'], 4_000, deadlineMs);
  const pct = mp.salida.match(/(\d{1,3})%/)?.[1] ?? 'otro';
  console.log(`memory_pressure=${mp.estado} | libre=${pct === 'otro' ? pct : `${pct}%`}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { ejecutarDiagnosticoMacOS(); } catch { console.log('[diagnostico-sigkill] error no fatal'); }
}
