"""Rebuild the one-file trader download; never include keys, ledgers, tests or fixtures.

    python3 package-trader.py          rebuild public/downloads/cheese-ram-trader.zip
    python3 package-trader.py --check  exit 1 unless the ZIP matches the current sources
"""
from pathlib import Path
import sys
import zipfile

source = Path(__file__).resolve().parent
scripts = source.parent
target = scripts.parent / 'public' / 'downloads' / 'cheese-ram-trader.zip'
ROOT = 'cheese-ram-trader'

# Exactly what `run.ts` needs at run time. rpc.ts imports ../shared/herdcheck,
# so the archive keeps both folders side by side.
RUNTIME = [
    'run.ts', 'trader.ts', 'policy.ts', 'chain.ts', 'rpc.ts', 'signer.ts', 'confirm.ts',
    'actions.ts', 'inspect.ts', 'state.ts', 'stateStore.ts',
    'package.json', 'tsconfig.json', 'bun.lock', 'README.md', 'start-trader.bat',
]

START_HERE = '''CHEESE RAM trader - start here
==============================

This folder runs on YOUR computer only. Nothing here is hosted, run or held by
CHEESEHub. It contains no keys and no trading record.

1. Install Bun from https://bun.sh
2. Open a terminal in the "ram-trader" folder inside this folder.
   Keep the "shared" folder next to it - the trader needs it.
3. Run:   bun install
4. Run:   bun run dry-run --account YOUR_ACCOUNT
          (read-only: shows what the trader would do right now)
5. Run:   bun run init --account YOUR_ACCOUNT
          (once only: creates the trader's record in state.local)
6. In the "ram-trader" folder, create a text file named  key.local
   containing only the PRIVATE key of the dedicated trading permission.
   Never use an owner or active key. Never share this file.
   macOS/Linux only:   chmod 600 key.local
7. Run:   bun run live --account YOUR_ACCOUNT --once
          (one cycle, then it exits - check the transaction it prints)
8. Run:   bun run live --account YOUR_ACCOUNT
          (keeps running, checks every hour; Ctrl+C stops it)

Windows, after steps 1-7 have worked once: double-click  start-trader.bat
in the "ram-trader" folder instead of step 8. It opens a window, runs the
trader and keeps the window open if it stops. Stop it with Ctrl+C, not the X.

Back up the state.local folder: it is the only record of the RAM the trader
bought and what it paid. README.md in "ram-trader" explains every rule.

Automated trading can lose funds. The trading key can send the account's CHEESE
anywhere, so keep only the working balance on that account.
'''


def entries() -> dict[str, bytes]:
    files = {f'{ROOT}/START-HERE.txt': START_HERE.encode()}
    for name in RUNTIME:
        data = (source / name).read_bytes()
        # Windows batch files need CRLF line endings whatever the checkout used.
        if name.endswith('.bat'):
            data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
        files[f'{ROOT}/ram-trader/{name}'] = data
    files[f'{ROOT}/shared/herdcheck.ts'] = (scripts / 'shared' / 'herdcheck.ts').read_bytes()
    return files


def build() -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries().items():
            # Fixed timestamp so an unchanged source rebuilds to the same listing.
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, data)
    print(f'Trader download rebuilt: {target.name}; no keys, ledger, tests or fixtures included.')


def check() -> int:
    if not target.exists():
        print('Trader download is missing; run package-trader.py.')
        return 1
    expected = entries()
    with zipfile.ZipFile(target) as archive:
        actual = {name: archive.read(name) for name in archive.namelist()}
    if list(actual) != list(expected):
        print('Trader download lists different files; run package-trader.py.')
        return 1
    stale = [name for name in expected if actual[name] != expected[name]]
    if stale:
        print('Trader download is out of date (' + ', '.join(stale) + '); run package-trader.py.')
        return 1
    print('Trader download matches the current sources.')
    return 0


if __name__ == '__main__':
    if '--check' in sys.argv[1:]:
        sys.exit(check())
    build()
