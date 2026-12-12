#!/usr/bin/env python3
"""Puente PTY temporal para medir el terminal de Filigranas (RF-16 / CA-10).

Hijo del relé: abre un pseudoterminal del anfitrión (igual que portable-pty en
`src-tauri/src/pty.rs`: TIOCSWINSZ + proceso con el pty como terminal de control)
y ejecuta dentro un programa. Comunica con el relé por stdin/stdout con líneas
JSON; los bytes del PTY van en base64 para no romper el enmarcado.

Uso: terminal-pty.py <cols> <rows> <comando> [args...]

stdin : {"op":"write","b64":...} | {"op":"resize","cols":..,"rows":..} | {"op":"exit"}
stdout: {"op":"ready"} | {"op":"data","b64":...} | {"op":"exit","status":..}

Sin estado entre ejecuciones; no toca cuentas, shell rc ni configuración.
"""
import base64
import errno
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios

TERM_ENV = {"TERM": "xterm-256color", "COLORTERM": "truecolor"}


def set_winsize(fd: int, cols: int, rows: int) -> None:
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def main() -> int:
    cols, rows = int(sys.argv[1]), int(sys.argv[2])
    argv = sys.argv[3:]
    if not argv:
        return 2

    pid, master = pty.fork()
    if pid == 0:  # hijo: pty como terminal de control, como en portable-pty
        os.environ.update(TERM_ENV)
        try:
            os.execvp(argv[0], argv)
        except OSError:
            os._exit(127)

    set_winsize(master, cols, rows)
    out = sys.stdout.buffer
    out.write(b'{"op":"ready"}\n')
    out.flush()

    def emit(obj: dict) -> None:
        out.write((json.dumps(obj) + "\n").encode())
        out.flush()

    running = True
    while running:
        rlist = [master, sys.stdin.buffer] if not sys.stdin.closed else [master]
        try:
            ready, _, _ = select.select(rlist, [], [], 0.05)
        except InterruptedError:
            continue
        for fd in ready:
            if fd is sys.stdin.buffer:
                line = sys.stdin.buffer.readline()
                if not line:  # el relé cerró: termina el hijo
                    running = False
                    break
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                op = msg.get("op")
                if op == "write":
                    try:
                        os.write(master, base64.b64decode(msg.get("b64", "")))
                    except OSError:
                        pass
                elif op == "resize":
                    try:
                        set_winsize(master, int(msg.get("cols", 80)), int(msg.get("rows", 24)))
                    except OSError:
                        pass
                elif op == "exit":
                    running = False
                    break
            else:
                try:
                    chunk = os.read(master, 65536)
                except OSError as e:
                    chunk = b""
                    if e.errno != errno.EIO:
                        raise
                if chunk:
                    emit({"op": "data", "b64": base64.b64encode(chunk).decode()})
                else:
                    running = False
                    break

    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        _, status = os.waitpid(pid, 0)
    except ChildProcessError:
        status = -1
    emit({"op": "exit", "status": status})
    return 0


if __name__ == "__main__":
    sys.exit(main())
