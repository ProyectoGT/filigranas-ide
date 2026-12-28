/**
 * Guardas comunes del arnés nativo de Windows y de la sonda de WebView2 (#292):
 * nada de esto arranca la aplicación ni escribe en el perfil.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** `hijo` es `padre` o cuelga de él, por componentes y sin distinguir mayúsculas (Windows). */
export function dentroDe(hijo, padre) {
  const r = relative(padre.toLowerCase(), hijo.toLowerCase());
  return r === '' || (r !== '..' && !r.startsWith('..\\') && !isAbsolute(r));
}

/** Ruta efectiva, siguiendo junctions y enlaces, aunque los últimos componentes aún no existan. */
export function rutaEfectiva(ruta) {
  let base = resolve(ruta); const resto = [];
  while (!existsSync(base) && dirname(base) !== base) { resto.unshift(basename(base)); base = dirname(base); }
  return join(realpathSync.native(base), ...resto);
}

/** Carpeta de trabajo nueva y fuera del perfil de usuario: las capturas muestran su ruta. */
export function exigirTrabajoNuevo(ruta) {
  if (!ruta) throw new Error('Falta --trabajo <carpeta nueva fuera del perfil de usuario>');
  if (existsSync(ruta)) throw new Error('--trabajo debe ser una carpeta nueva: ya existe');
  if (dentroDe(rutaEfectiva(ruta), rutaEfectiva(process.env.USERPROFILE))) throw new Error('--trabajo no puede estar dentro de %USERPROFILE% (las capturas mostrarían la ruta del usuario)');
}

/** Rechaza producción y exige que el binario se compilara con el identificador aislado. */
export function exigirBinarioAislado(exe, id) {
  if (process.platform !== 'win32') throw new Error('Solo para Windows.');
  if (id === 'com.filigranas.ide' || !/^[\w.-]*validacion[\w.-]*$/.test(id)) throw new Error(`Identificador no aislado: ${id}`);
  if (!existsSync(exe)) throw new Error(`No existe el binario ${exe}`);
  // El perfil lo decide el identificador compilado, no el argumento. En el binario va entre la versión y la CSP:
  // con los valores literales de este checkout a ambos lados, otro identificador no puede coincidir.
  const { productName, version, app } = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  if (!readFileSync(exe).includes(productName + version + id + app.security.csp)) throw new Error(`El binario no consta compilado con ${id}, la versión ${version} y la CSP de este checkout: podría abrir otro perfil`);
}

/**
 * Antes de cada arranque: la app lanza la actualización de las CLI reales en su `setup`, así que
 * comprobarlo por IPC llega tarde. Un perfil de ensayo no las actualiza salvo activación expresa
 * (`cli_auto_update` = 1, #305): se lee la base del perfil aislado, en solo lectura.
 * RF-28 puede sustituirla al arrancar por la copia preparada, antes de esa actualización, o conservarla
 * si la restauración falla: se comprueban las dos por separado. Una base que no se puede leer también aborta.
 * RF-28 renombra solo el archivo principal de la copia: con WAL o journal propios, lo leído aquí no sería
 * lo que se aplica, así que aborta. También con cabecera WAL (byte 18 = 2): abrirla crearía esos archivos. La base vigente sí se abre con su WAL, como hace la app.
 */
export function exigirSinActualizacionDeCli(id) {
  const preparada = join(process.env.APPDATA, id, 'filigranas.db.restore-pending');
  if (existsSync(preparada) && (readFileSync(preparada)[18] === 2 || ['-wal', '-shm', '-journal'].some(s => existsSync(preparada + s)))) throw new Error('La copia preparada para restaurar está en modo WAL o tiene archivos auxiliares de SQLite: no consta qué valor se aplicaría.');
  for (const base of [join(process.env.APPDATA, id, 'filigranas.db'), preparada]) {
    const nombre = basename(base);
    if (!existsSync(base)) continue; // Sin base (perfil nuevo): apagada por defecto. Sin copia preparada: nada que aplicar.
    let valor;
    try {
      const db = new DatabaseSync(base, { readOnly: true });
      try {
        const hay = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
        valor = hay && db.prepare('SELECT value FROM settings WHERE key = ?').get('cli_auto_update')?.value;
      } finally { db.close(); }
    } catch (e) { throw new Error(`No se pudo comprobar la actualización automática de CLI en ${nombre} del perfil aislado: ${e.message}`); }
    if (valor === '1') throw new Error(`El perfil aislado tiene activa la actualización automática de CLI en ${nombre}: desactívala antes de medir.`);
  }
}

export function ps(script) {
  // Con límite: una consulta CIM colgada bloquearía toda la prueba prolongada.
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`PowerShell: ${r.error?.message ?? r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : [];
}

/** Valor completo de `--nombre=…` en una línea de órdenes, con o sin comillas y con espacios. */
export function argumento(linea, nombre) {
  const m = linea?.match(new RegExp(`"--${nombre}=([^"]*)"|--${nombre}="([^"]*)"|--${nombre}=(\\S+)`));
  return m ? m[1] ?? m[2] ?? m[3] : null;
}

/** Procesos del sistema. De la línea de órdenes de WebView2 solo se conservan el tipo y la carpeta de datos. */
export function procesos() {
  const l = ps("Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,@{n='Creado';e={$_.CreationDate.ToFileTimeUtc()}},@{n='Linea';e={if ($_.Name -eq 'msedgewebview2.exe') { $_.CommandLine } else { $null }}} | ConvertTo-Json -Compress");
  // Una lista vacía es una consulta fallida: tomarla por buena daría «0 huérfanos».
  if (Array.isArray(l) && !l.length) throw new Error('La consulta de procesos no devolvió ninguno');
  return (Array.isArray(l) ? l : [l]).map(({ Linea, ...p }) => ({ ...p,
    Tipo: p.Name === 'msedgewebview2.exe' ? argumento(Linea, 'type') ?? 'browser' : null, Datos: argumento(Linea, 'user-data-dir') }));
}

/**
 * Contadores crudos del árbol, con la app en `arbol[0]`. CIM omite sin error lo que no encuentra: si falta la app
 * o un WebView2 que sigue vivo, o falla la consulta, se reintenta una vez y después se rechaza. Lo que ya terminó no
 * invalida la lectura. `ElapsedTime` crudo es la hora de creación: descarta filas de un PID reutilizado.
 */
export function leerContadores(arbol, campos) {
  if (!arbol.length) throw new Error('Sin contadores de la app: ya no existe');
  const filtro = arbol.map(p => `IDProcess=${p.ProcessId}`).join(' or ');
  for (let intento = 1; ; intento++) {
    try {
      const l = ps(`Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "${filtro}" | Select-Object IDProcess,Name,ElapsedTime,${campos.join(',')} | ConvertTo-Json -Compress`);
      const deEl = (f, p) => f.IDProcess === p.ProcessId && Math.abs(Number(f.ElapsedTime) - p.Creado) < 10000; // 1 ms
      const filas = (Array.isArray(l) ? l : [l]).filter(f => arbol.some(p => deEl(f, p)) && campos.every(c => f[c] != null && Number.isFinite(Number(f[c]))));
      const faltan = arbol.filter(p => (p === arbol[0] || /^msedgewebview2\.exe$/i.test(p.Name)) && !filas.some(f => deEl(f, p)));
      const vivos = faltan.length ? procesos() : [];
      if (faltan.includes(arbol[0]) || faltan.some(p => vivos.some(v => v.ProcessId === p.ProcessId && v.Creado === p.Creado))) throw new Error(`Faltan contadores de ${faltan.map(p => p.Name).join(', ')}`);
      return filas;
    } catch (e) { if (intento === 2) throw e; }
  }
}

/** Quien escucha en el puerto CDP debe ser del árbol recién lanzado: dos instancias pueden arrancar a la vez. */
export function exigirPuertoPropio(puerto, arbol) {
  const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'latin1', timeout: 30000 });
  if (r.error || r.status !== 0) throw new Error(`netstat: ${r.error?.message ?? r.status}`);
  // Solo la dirección a la que se conectan los scripts. Escucha = extremo remoto 0.0.0.0:0; el texto del estado depende del idioma.
  const pids = r.stdout.split('\n').map(l => l.trim().split(/\s+/)).filter(c => c[1] === `127.0.0.1:${puerto}` && c[2] === '0.0.0.0:0').map(c => Number(c.at(-1)));
  if (!pids.length || pids.some(pid => !arbol.some(p => p.ProcessId === pid))) throw new Error(`El puerto CDP ${puerto} no es de la app recién lanzada`);
}

/** Estado de la ventana, para no atribuir a la app la memoria de un documento vacío o de otra página. */
export const VISTA = "(location.href === 'about:blank' ? 'blank' : location.hostname === 'tauri.localhost' && document.querySelector('.desk') ? 'app' : 'otra')";
/** Se marca el documento antes de medir: si al terminar falta la marca, se recargó y la muestra no vale. */
export const MARCAR_VISTA = `(window.__toma = true, ${VISTA})`;
export const VISTA_MARCADA = `(window.__toma ? ${VISTA} : 'recargada')`;

/** El WebView2 debe usar una carpeta de datos dentro del perfil aislado. */
export function exigirWebviewAislado(arbol, id) {
  const esperada = rutaEfectiva(join(process.env.LOCALAPPDATA, id));
  const datos = [...new Set(arbol.filter(p => p.Datos).map(p => p.Datos))];
  if (!datos.length || datos.some(d => !dentroDe(rutaEfectiva(d), esperada))) throw new Error(`El WebView2 no usa el perfil aislado: ${datos.join(', ') || 'sin --user-data-dir'}`);
}
