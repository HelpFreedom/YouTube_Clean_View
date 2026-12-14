"""Verify pinned assets and package only the allowlisted, unpacked extension."""
import hashlib
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'extension'
FILES = set("""
manifest.json NOTICE.txt
background.js shared.js content.js content.css
offscreen.html offscreen.js inference.mjs score.mjs
popup.html popup.css popup.js
icons/16.png icons/32.png icons/48.png icons/128.png
""".split())


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def main():
    files = FILES.copy()
    for line in (ROOT / 'scripts/assets.sha256').read_text().splitlines():
        expected, name = line.split()
        if not name.startswith(('vendor/', 'model/')) or '..' in Path(name).parts:
            raise ValueError(name)
        if sha(SOURCE / name) != expected:
            raise ValueError(f'Wrong SHA-256 for {name}')
        files.add(name)
    actual = set()
    for path in SOURCE.rglob('*'):
        if path.is_symlink():
            raise ValueError(f'Symlink: {path}')
        if path.is_file():
            actual.add(path.relative_to(SOURCE).as_posix())
    if files != actual:
        raise ValueError(f'Unexpected or missing files: {sorted(actual ^ files)}')
    dist = ROOT / 'dist'
    dist.mkdir(exist_ok=True)
    target = dist / 'YouTube-Clean-View.zip'
    with ZipFile(target, 'w') as package:
        for name in sorted(files):
            item = ZipInfo(name)
            item.external_attr = 0o100644 << 16
            package.writestr(item, (SOURCE / name).read_bytes(), compress_type=ZIP_DEFLATED)
    with ZipFile(target) as package:
        if package.testzip() or set(package.namelist()) != files:
            raise ValueError('Archive integrity check failed')
    line = f'{sha(target)}  {target.name}\n'
    target.with_suffix('.zip.sha256').write_text(line, encoding='ascii')
    print(line, end='')


if __name__ == '__main__':
    main()
