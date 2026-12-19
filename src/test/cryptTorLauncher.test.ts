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