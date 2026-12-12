#!/usr/bin/env node
/**
 * Relé HTTP temporal para medir el terminal de Filigranas (RF-16 / CA-10).
 *
 * Transporte controlado y etiquetado: sustituye el canal IPC de Tauri por HTTP
 * local, y portable-pty por `terminal-pty.py` (mismo PTY del kernel macOS y
 * misma llamada TIOCSWINSZ; véase `src-tauri/src/pty.rs`, solo lectura).
 * Sin dependencias: módulos estándar de Node.
 *
 *   POST /spawn  {cols,rows,argv:[...]}  arranca terminal-pty.py con ese comando
 *   POST /write  {b64}                   escribe en el PTY
 *   POST /resize {cols,rows}             TIOCSWINSZ sobre el PTY
 *   GET  /poll                            {datos:[b64...], vivo}
 *   GET  /transcript                      {b64} copia íntegra leída del PTY
 *   POST /kill                            termina el hijo
 *
 * Uso: node terminal-relay.mjs <puerto> <archivo-transcript>
 * Escucha solo en 127.0.0.1; sin estado entre ejecuciones.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || 0);
const TRANSCRIPT = process.argv[3] || null;

let hijo = null;
let pendientes = [];
let transcript = Buffer.alloc(0);
let idSesion = 0;

function arranca(cols, rows, argv) {
  mata();
  const sid = ++idSesion;
  hijo = spawn('python3', [join(DIR, 'terminal-pty.py'), String(cols), String(rows), ...argv], { stdio: ['pipe', 'pipe', 'inherit'] });
  const actual = hijo;
  let listo = false;
  hijo.stdout.setEncoding('utf8');
  let resto = '';
  hijo.stdout.on('data', (s) => {
    resto += s;
    let i;
    while ((i = resto.indexOf('\n')) >= 0) {
      const linea = resto.slice(0, i);
      resto = resto.slice(i + 1);
      try {
        const msg = JSON.parse(linea);
        if (msg.op === 'ready') listo = true;
        else if (msg.op === 'data') {
          const bytes = Buffer.from(msg.b64, 'base64');
          transcript = Buffer.concat([transcript, bytes]);
          pendientes.push(bytes);
        } else if (msg.op === 'exit') listo = false;
      } catch { /* línea parcial */ }
    }
  });
  return {
    promesa: new Promise((resolve) => {
      const t = setInterval(() => {
        if (listo) { clearInterval(t); resolve(sid); }
        else if (actual.exitCode !== null) { clearInterval(t); resolve(null); }
      }, 30);
      setTimeout(() => { clearInterval(t); resolve(actual.exitCode !== null ? null : sid); }, 5000).unref?.();
    }),
    pid: hijo.pid,
    sid,
  };
}

function mata() {
  if (hijo && hijo.exitCode === null) {
    hijo.stdin.end();
    hijo.kill('SIGTERM');
  }
  hijo = null;
}

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.end();
  const manda = (obj, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'POST') {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; if (cuerpo.length > 20e6) req.destroy(); });
    req.on('end', () => {
      let json = {};
      try { json = cuerpo ? JSON.parse(cuerpo) : {}; } catch { return manda({ error: 'json' }, 400); }
      if (req.url === '/spawn') {
        const argv = Array.isArray(json.argv) && json.argv.length ? json.argv : ['/bin/sh'];
        const { promesa, pid, sid } = arranca(Number(json.cols) || 80, Number(json.rows) || 24, argv.map(String));
        return promesa.then((ok) => manda({ pid, sid, vivo: ok !== null }));
      }
      if (req.url === '/write' && hijo) { hijo.stdin.write(JSON.stringify({ op: 'write', b64: String(json.b64 || '') }) + '\n'); return manda({ ok: true }); }
      if (req.url === '/resize' && hijo) { hijo.stdin.write(JSON.stringify({ op: 'resize', cols: Number(json.cols) || 80, rows: Number(json.rows) || 24 }) + '\n'); return manda({ ok: true }); }
      if (req.url === '/kill') { mata(); return manda({ ok: true }); }
      return manda({ error: 'desconocido' }, 404);
    });
    return;
  }
  if (req.method === 'GET') {
    if (req.url === '/poll') { const datos = pendientes; pendientes = []; return manda({ datos: datos.map((b) => b.toString('base64')), vivo: !!(hijo && hijo.exitCode === null) }); }
    if (req.url === '/transcript') return manda({ b64: transcript.toString('base64') });
    return manda({ error: 'desconocido' }, 404);
  }
  res.writeHead(405); res.end();
});

server.listen(PORT, '127.0.0.1', () => {
  const real = server.address().port;
  console.log(`RELE ${real}`);
});
process.on('SIGTERM', () => { mata(); guarda(); server.close(); process.exit(0); });
process.on('SIGINT', () => { mata(); guarda(); server.close(); process.exit(0); });

// Guarda el transcript al terminar (SIGTERM/SIGINT) para evidencia.
function guarda() {
  if (TRANSCRIPT && transcript.length) {
    try { writeFileSync(TRANSCRIPT, transcript); } catch { /* mejor esfuerzo */ }
  }
}
