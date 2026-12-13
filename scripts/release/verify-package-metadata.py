"""Read package metadata in place. Never extract or install a second .app."""
import plistlib
import struct
import sys
import tarfile
from pathlib import Path

filename, target, version = sys.argv[1:4]
native_binary = '--binary' in sys.argv[4:]
# Supported matrix (CA-11). Linux waits for DEC-09; anything else must not fall
# through to the Windows checks and pass as a PE launcher.
if target not in ('aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc'):
    raise SystemExit(f'Unsupported release target: {target}')
if target.endswith('apple-darwin'):
    with tarfile.open(filename) as archive:
        members = archive.getmembers()
        for suffix in ['/Contents/Info.plist', '/Contents/MacOS/filigranas']:
            matches = [m for m in members if m.name.endswith(suffix)]
            if len(matches) != 1 or not matches[0].isfile():
                raise ValueError('Missing or duplicate bundle metadata')
            data = archive.extractfile(matches[0]).read()
            if suffix.endswith('.plist'):
                info = plistlib.loads(data)
                if info['CFBundleShortVersionString'] != version or info['CFBundleIdentifier'] != 'com.filigranas.ide':
                    raise ValueError('Bundle identity/version mismatch')
            else:
                magic, cpu = struct.unpack('<II', data[:8])
                expected = 0x0100000C if target.startswith('aarch64') else 0x01000007
                if magic != 0xFEEDFACF or cpu != expected:
                    raise ValueError('Mach-O architecture mismatch')
else:
    data = Path(filename).read_bytes()
    offset = struct.unpack_from('<I', data, 0x3C)[0]
    if data[:2] != b'MZ' or data[offset:offset+4] != b'PE\x00\x00' or struct.unpack_from('<H', data, offset+4)[0] not in ([0x8664] if native_binary else [0x14C, 0x8664]):
        raise ValueError('Invalid Windows PE architecture')
    # Version-resource string fields are UTF-16LE and DWORD aligned. The key
    # text can also appear by chance in the compiled code, so inspect every
    # occurrence instead of trusting the first match.
    for key in ['FileVersion', 'ProductVersion']:
        marker = (key + '\x00').encode('utf-16le')
        values = []
        position = 0
        while (start := data.find(marker, position)) >= 0:
            position = start + 1
            start += len(marker)
            while data[start:start+2] == b'\x00\x00':
                start += 2
            end = start
            while end + 1 < len(data) and data[end:end+2] != b'\x00\x00':
                end += 2
            values.append(data[start:end].decode('utf-16le', 'replace'))
        if not values:
            raise ValueError('Missing PE version resource')
        if version not in values:
            raise ValueError(f'PE {key} mismatch: {values!r}')
print(f'Verified embedded metadata: {target} {version}' + (' (x64 native binary)' if native_binary else ' (NSIS launcher; payload target attested by build job)' if target.endswith('msvc') else ''))
