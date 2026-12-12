#!/usr/bin/env python3
"""TUI real (ncurses vía curses de la stdlib) para medir el terminal actual.

Dibuja un marco en pantalla alternativa, emite `TUI-LISTO {cols}x{rows}` por
stderr y al recibir SIGWINCH (TIOCSWINSZ desde el relé) adopta la geometría
nueva del kernel (`os.get_terminal_size` + `curses.resizeterm`), redibuja y
emite `TUI-REDIM {cols}x{rows}`. Tras 2,5 s sin más cambios termina con
`TUI-FIN`.
"""
import curses
import os
import signal
import sys


def main(stdscr):
    curses.curs_set(0)
    estado = {"redo": True, "marcas": 0}

    def en_winch(signum, frame):
        estado["redo"] = True

    signal.signal(signal.SIGWINCH, en_winch)

    while True:
        if estado["redo"]:
            estado["redo"] = False
            try:
                ts = os.get_terminal_size(sys.stderr.fileno())
                curses.resizeterm(ts.lines, ts.columns)
            except OSError:
                pass
            alto, ancho = stdscr.getmaxyx()
            stdscr.erase()
            try:
                stdscr.box()
                stdscr.addstr(0, 2, f" TUI-FILIGRA {ancho}x{alto} "[: max(1, ancho - 3)])
                stdscr.addstr(1, 2, "ncurses + redibujo SIGWINCH"[: max(1, ancho - 3)])
                stdscr.move(max(0, alto - 1), 0)
                stdscr.refresh()
            except curses.error:
                pass
            etiqueta = "TUI-LISTO" if estado["marcas"] == 0 else "TUI-REDIM"
            estado["marcas"] += 1
            sys.stderr.write(f"{etiqueta} {ancho}x{alto}\r")
            sys.stderr.flush()
        curses.napms(50)
        espera = 0
        while not estado["redo"] and espera < 2500:
            curses.napms(100)
            espera += 100
        if not estado["redo"]:
            break
    sys.stderr.write("TUI-FIN\r")
    sys.stderr.flush()


if __name__ == "__main__":
    curses.wrapper(main)
