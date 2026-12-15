#!/usr/bin/env python3
"""Sonda de negociación de protocolos: corre DENTRO del PTY y comprueba lo que
el emulador de verdad (xterm.js + Kitty/Sixel en este arnés) contesta a cada
consulta.

Emite una única línea `SONDA {json}` con las respuestas crudas (escapadas) que
leyó de su stdin (el PTY), más su entorno. Cada consulta lee con tiempo límite;
sin respuesta cuenta como ``null``.

Consultas: DA1 (\x1b[c), DA2 (\x1b[>c), DA3 (\x1b[=c), XTSMGRAPHICS sixel
(\x1b[?2;1;0S), Kitty query estándar (a=q, sin silenciar → i=31;OK), Kitty query
con q=1 (OK suprimido → null), Kitty imagen 8×8 RGBA f=32 con q=1 (OK
suprimido; el pintado se mide en la capa del arnés, no aquí), OSC 11, DECRQM
2026/2004/1049, CPR (\x1b[6n) y tamaño de celdas (\x1b[18t / \x1b[14t).
"""
import base64
import json
import os
import select
import sys
import time

ESPERA = 0.8  # s por consulta


def lee_respuesta(espera=ESPERA):
    """Lee bytes de stdin hasta que pase `espera` sin nada nuevo."""
    import termios
    import tty
    fd = sys.stdin.fileno()
    previo = termios.tcgetattr(fd)
    tty.setraw(fd)
    try:
        bufer = bytearray()
        fin = time.time() + espera
        while time.time() < fin:
            r, _, _ = select.select([sys.stdin], [], [], max(0, fin - time.time()))
            if not r:
                continue
            trozo = os.read(fd, 4096)
            if not trozo:
                break
            bufer += trozo
            fin = time.time() + 0.12  # silencio de 120 ms = respuesta completa
        return bytes(bufer)
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, previo)


def consulta(nombre, bytes_salida, espera=ESPERA):
    sys.stdout.buffer.write(bytes_salida)
    sys.stdout.flush()
    return {nombre: base64.b64encode(lee_respuesta(espera)).decode()}


def imagen_rgba(color, ancho, alto):
    r, g, b = color
    return bytes((r, g, b, 255)) * (ancho * alto)


def main():
    resultados = {
        "term": os.environ.get("TERM"),
        "colorterm": os.environ.get("COLORTERM"),
        "tty": os.ttyname(0) if os.isatty(0) else None,
        "isatty": os.isatty(0),
    }
    # Kitty: consulta de capacidad estándar, forma del spec (a=q, sin q=1):
    # debe responder \x1b_Gi=31;OK\x1b\\ sin pintar nada.
    kitty_q = b"\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\"
    # Kitty: la misma consulta con q=1 (OK suprimido): debe responder null.
    kitty_q1 = b"\x1b_Gi=34,s=1,v=1,a=q,t=d,f=24,q=1;AAAA\x1b\\"
    # Kitty: imagen 8x8 magenta en RGBA crudo (f=32, 4 bytes por píxel) con q=1
    # (OK suprimido): sin respuesta aquí; el pintado se verifica por píxeles
    # en la capa superpuesta del arnés.
    kitty_img = b"\x1b_Gf=32,s=8,v=8,i=33,q=1,a=T;" + base64.b64encode(imagen_rgba((255, 0, 255), 8, 8)) + b"\x1b\\"
    pruebas = [
        ("da1", b"\x1b[c", 0.8),
        ("da2", b"\x1b[>c", 0.8),
        ("da3", b"\x1b[=c", 0.8),
        ("xtsmgraphics_sixel", b"\x1b[?2;1;0S", 0.8),
        ("kitty_query", kitty_q, 0.8),
        ("kitty_query_q1", kitty_q1, 0.8),
        ("kitty_imagen", kitty_img, 0.8),
        ("osc11_fondo", b"\x1b]11;?\x07", 0.8),
        ("decrqm_2026_sync", b"\x1b[?2026$p", 0.8),
        ("decrqm_2004_paste", b"\x1b[?2004$p", 0.8),
        ("decrqm_1049_alt", b"\x1b[?1049$p", 0.8),
        ("cpr_cursor", b"\x1b[6n", 0.8),
        ("csi_18t_celdas", b"\x1b[18t", 0.8),
        ("csi_14t_pixeles", b"\x1b[14t", 0.8),
    ]
    for nombre, salida, espera in pruebas:
        resultados.update(consulta(nombre, salida, espera))
    sys.stdout.write("\r\nSONDA " + json.dumps(resultados, sort_keys=True) + "\r\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
