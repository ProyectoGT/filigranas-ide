"""Emit fixed RF-16 fixtures from inside the Windows pseudoconsole."""
import base64
import ctypes
from ctypes import wintypes
import msvcrt
import sys


ENABLE_PROCESSED_OUTPUT = 0x0001
ENABLE_VIRTUAL_TERMINAL_PROCESSING = 0x0004


def main():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    get_mode = kernel.GetConsoleMode
    get_mode.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    get_mode.restype = wintypes.BOOL
    set_mode = kernel.SetConsoleMode
    set_mode.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    set_mode.restype = wintypes.BOOL
    stdout = msvcrt.get_osfhandle(sys.stdout.fileno())
    mode = wintypes.DWORD()
    if not get_mode(stdout, ctypes.byref(mode)) or not set_mode(stdout, mode.value | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING):
        raise ctypes.WinError(ctypes.get_last_error())

    rgba = base64.b64encode(bytes((255, 0, 255, 255)) * 64)
    kitty = b'\x1b_Gf=32,s=8,v=8,i=33,q=1,a=T;' + rgba + b'\x1b\\'
    sixel = b'\x1bPq"1;1;8;8#0;2;100;0;100#0!8~-!8~\x1b\\'
    try:
        sys.stdout.buffer.write(
            b'\r\nRF16-BEGIN\r\n'
            + kitty + b'\r\n' + sixel + b'\r\n'
            + 'RF16-UNICODE 🌱 fin\r\n'.encode("utf-8")
            + b'\x1b[38;2;1;183;211mRF16RGB\x1b[0m\r\nRF16-END\r\n'
        )
        sys.stdout.buffer.flush()
    finally:
        if not set_mode(stdout, mode.value):
            raise ctypes.WinError(ctypes.get_last_error())


if __name__ == "__main__":
    main()
