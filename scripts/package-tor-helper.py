"""Rebuild the Mac download from the shipped, version-matched sources."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
downloads = root / 'public' / 'downloads'
with ZipFile(downloads / 'cheesecrypt-tor-helper-mac.zip', 'w', compression=ZIP_DEFLATED) as archive:
    sources = {
        'start-tor-helper.command': (root / 'scripts' / 'start-tor-helper.command', 0o100755),
        'cheesecrypt-tor-proxy-v1.9.mjs': (downloads / 'cheesecrypt-tor-proxy-v1.9.mjs', 0o100644),
    }
    for name, (source, mode) in sources.items():
        info = ZipInfo(f'cheesecrypt-tor-helper-mac/{name}', (2026, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = mode << 16
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, source.read_bytes())