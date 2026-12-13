"""Extract an authenticated Actions ZIP without trusting its paths or metadata layout."""
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import zipfile

TARGETS = ('aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc')


def extract(archive, destination, target):
    if target not in TARGETS:
        raise ValueError(f'Unsupported release target: {target}')
    root = Path(destination) / target
    root.mkdir(parents=True)
    try:
        with zipfile.ZipFile(archive) as source:
            seen = set()
            provenance = []
            for entry in source.infolist():
                name = PurePosixPath(entry.filename)
                if (name.is_absolute() or '..' in name.parts or '\\' in entry.filename
                        or entry.filename in seen or (entry.external_attr >> 16) & 0o170000 == 0o120000):
                    raise ValueError('Unsafe or duplicate ZIP entry')
                seen.add(entry.filename)
                if entry.is_dir():
                    if name.parts != (target,):
                        raise ValueError('Unexpected directory')
                    continue
                if name.parts not in [('release-info.json',), (target, 'release-info.json')]:
                    if len(name.parts) != 2 or name.parts[0] != target or not name.name.startswith(target + '-'):
                        raise ValueError('Unexpected artifact entry')
                if entry.file_size > 512 * 1024 * 1024:
                    raise ValueError('Oversized artifact')
                data = source.read(entry)
                if name.name == 'release-info.json':
                    provenance.append(json.loads(data))
                output = root / name.name
                if output.exists():
                    raise ValueError('Artifact collision')
                output.write_bytes(data)
            if len(provenance) != 1:
                raise ValueError('Exactly one provenance file required')
    except BaseException:
        # A rejected or corrupted archive must not leave half an artifact behind.
        shutil.rmtree(root, ignore_errors=True)
        raise


if __name__ == '__main__':
    extract(*sys.argv[1:])
