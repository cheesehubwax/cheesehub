// @vitest-environment node
import { existsSync, readFileSync, mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const launcher = readFileSync('public/downloads/start-tor-helper.bat', 'utf8');
const commands = launcher.split(/\r?\n/).map(line => line.trim()).filter(line => line && !/^rem\b/i.test(line) && !/^echo\b/i.test(line));

describe('Windows Tor helper launcher safeguards', () => {
  it('only launches the shipped helper, never Tor or an installer', () => {
    const helper = launcher.match(/^node "([^"]+\.mjs)"$/m)?.[1];
    expect(helper).toBe('cheesecrypt-tor-proxy-v1.9.mjs');
    expect(readFileSync(`public/downloads/${helper}`, 'utf8')).toContain("server.listen(LISTEN_PORT, '127.0.0.1'");
    expect(commands.some(command => /\b(start|tor\.exe|taskkill|sc|net|curl|powershell|winget|msiexec)\b/i.test(command))).toBe(false);
    expect(commands.filter(command => /^node "/.test(command))).toHaveLength(1);
  });

  it('checks prerequisites before asking for manual Tor startup and running', () => {
    const run = launcher.indexOf('node "cheesecrypt-tor-proxy-v1.9.mjs"');
    expect(launcher.indexOf('cd /d "%~dp0"')).toBeLessThan(run);
    expect(launcher.indexOf('where node')).toBeLessThan(run);
    expect(launcher.indexOf('>= 18 ? 0 : 1')).toBeLessThan(run);
    expect(launcher.indexOf('if not exist "cheesecrypt-tor-proxy-v1.9.mjs"')).toBeLessThan(run);
    expect(launcher.indexOf('pause >nul')).toBeLessThan(run);
    expect(commands).toContain('if errorlevel 1 goto failed');
    expect(commands).toContain('pause');
  });
});

describe('Mac Tor helper launcher safeguards', () => {
  const mac = readFileSync('scripts/start-tor-helper.command', 'utf8');

  it('ships exact sources only in a ZIP with executable Mac permissions', () => {
    expect(existsSync('public/downloads/start-tor-helper.command')).toBe(false);
    execFileSync('python3', ['-c', `
from pathlib import Path
from zipfile import ZipFile
d = Path('public/downloads')
sources = {
    'start-tor-helper.command': Path('scripts/start-tor-helper.command'),
    'cheesecrypt-tor-proxy-v1.9.mjs': d / 'cheesecrypt-tor-proxy-v1.9.mjs',
}
with ZipFile(d / 'cheesecrypt-tor-helper-mac.zip') as z:
    assert z.testzip() is None
    assert set(z.namelist()) == {'cheesecrypt-tor-helper-mac/start-tor-helper.command', 'cheesecrypt-tor-helper-mac/cheesecrypt-tor-proxy-v1.9.mjs'}
    for i in z.infolist():
        assert z.read(i) == sources[Path(i.filename).name].read_bytes()
        assert i.create_system == 3
    assert (z.getinfo('cheesecrypt-tor-helper-mac/start-tor-helper.command').external_attr >> 16) & 0o777 == 0o755
`]);
  });

  it.each(['success', 'old-node', 'missing-helper', 'helper-error'])('handles %s without installing Tor or retrying', scenario => {
    const folder = mkdtempSync(join(tmpdir(), 'crypt mac launcher '));
    try {
      writeFileSync(join(folder, 'start-tor-helper.command'), mac);
      writeFileSync(join(folder, 'node'), `#!/bin/bash\nif [ "$1" = '-e' ]; then exit ${scenario === 'old-node' ? 1 : 0}; fi\nprintf '%s\\n' "$1" >> "$CALLS"\nexit ${scenario === 'helper-error' ? 7 : 0}\n`);
      chmodSync(join(folder, 'node'), 0o755);
      if (scenario !== 'missing-helper') writeFileSync(join(folder, 'cheesecrypt-tor-proxy-v1.9.mjs'), 'test fixture');
      const calls = join(folder, 'calls');
      const result = spawnSync('/bin/bash', [join(folder, 'start-tor-helper.command')], { input: '\n\n', encoding: 'utf8', env: { ...process.env, PATH: `${folder}:/usr/bin:/bin`, CALLS: calls } });
      expect(result.status).toBe(scenario === 'success' ? 0 : scenario === 'helper-error' ? 7 : 1);
      if (scenario === 'old-node' || scenario === 'missing-helper') {
        expect(() => readFileSync(calls)).toThrow();
        expect(result.stdout).toContain(scenario === 'old-node' ? 'Node.js 18 or newer is required' : 'was not found');
      } else {
        expect(readFileSync(calls, 'utf8')).toBe('cheesecrypt-tor-proxy-v1.9.mjs\n');
        expect(result.stdout).toContain('This launcher does not start, install or stop Tor.');
        if (scenario === 'helper-error') expect(result.stdout).toContain('does not retry');
      }
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('waits for manual confirmation and never contains Tor-management commands', () => {
    const run = mac.indexOf("node 'cheesecrypt-tor-proxy-v1.9.mjs'");
    expect(mac.indexOf('read -r _', mac.indexOf('Open Tor Browser yourself'))).toBeLessThan(run);
    expect(mac).not.toMatch(/^\s*(?:open|brew|curl|sudo|kill|tor|osascript|xattr)\b/m);
    expect(mac.match(/^node '.*\.mjs'$/gm)).toHaveLength(1);
  });
});

describe('Windows partial Anchor launcher safeguards', () => {
  const raw = readFileSync('public/downloads/start-anchor-partial-tor.bat', 'latin1');
  const lines = raw.split('\r\n');
  const cmds = lines.map(l => l.trim()).filter(l => l && !/^rem\b/i.test(l) && !/^echo\b/i.test(l));
  const at = (text: string) => { const i = raw.indexOf(text); expect(i, text).toBeGreaterThan(-1); return i; };

  it('is a plain Windows batch file', () => {
    expect(/^[\x09\x0d\x0a\x20-\x7e]*$/.test(raw)).toBe(true);
    expect(raw.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    // No command separators or redirects hidden in the printed notice.
    expect(lines.filter(l => /^echo\b/i.test(l)).some(l => /[&|<>^]/.test(l))).toBe(false);
  });

  it('opens only Anchor, once, pointed at the local Tor port with no local name lookups', () => {
    const starts = cmds.filter(c => /^start\b/i.test(c));
    expect(starts).toEqual(['start "" "%ANCHOR%" --proxy-server=socks5://127.0.0.1:%PORT% "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"']);
    expect(cmds.some(c => /\b(tor\.exe|taskkill|sc|net|curl|powershell|winget|msiexec|node|reg|del)\b/i.test(c))).toBe(false);
    expect([...raw.matchAll(/set "PORT=(\d*)"/g)].map(m => m[1])).toEqual(['', '9150', '9050']);
  });

  it('refuses when Tor is not found, Anchor is already open or the program is missing', () => {
    const start = at('start "" "%ANCHOR%"');
    expect(at('if not defined PORT goto notor')).toBeLessThan(start);
    expect(at('if not errorlevel 1 goto running')).toBeLessThan(start);
    expect(at('if not defined ANCHOR goto noanchor')).toBeLessThan(start);
    expect(at('if /i not "%~x1"==".exe" goto notexe')).toBeLessThan(start);
    for (const label of [':noanchor', ':notexe', ':running', ':notor', ':failed']) expect(at(`\r\n${label}\r\n`)).toBeGreaterThan(start);
    expect(raw).toContain('Anchor was NOT opened.');
    expect(raw).toContain('This launcher does not close other programs.');
  });

  it('states the gap and the VPN need, then waits for a key before opening Anchor', () => {
    const start = at('start "" "%ANCHOR%"');
    const order = ['PARTIAL COVER ONLY', 'NOT COVERED: Anchor\'s own link to its relay service', 'Switch on a VPN app yourself BEFORE you continue', 'does not start, install or stop Tor or a VPN', 'does not make you anonymous', 'not made or endorsed by Greymass', 'pause >nul'].map(text => { const i = raw.indexOf(text, at('\r\n:notice\r\n')); expect(i, text).toBeGreaterThan(-1); return i; });
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[order.length - 1]).toBeLessThan(start);
  });
});
