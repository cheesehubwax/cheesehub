// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const launcher = readFileSync('public/downloads/start-tor-helper.bat', 'utf8');
const commands = launcher.split(/\r?\n/).map(line => line.trim()).filter(line => line && !/^rem\b/i.test(line) && !/^echo\b/i.test(line));

describe('Windows Tor helper launcher safeguards', () => {
  it('only launches the shipped helper, never Tor or an installer', () => {
    const helper = launcher.match(/^node "([^"]+\.mjs)"$/m)?.[1];
    expect(helper).toBe('cheesecrypt-tor-proxy-v1.8.mjs');
    expect(readFileSync(`public/downloads/${helper}`, 'utf8')).toContain("server.listen(LISTEN_PORT, '127.0.0.1'");
    expect(commands.some(command => /\b(start|tor\.exe|taskkill|sc|net|curl|powershell|winget|msiexec)\b/i.test(command))).toBe(false);
    expect(commands.filter(command => /^node "/.test(command))).toHaveLength(1);
  });

  it('checks prerequisites before asking for manual Tor startup and running', () => {
    const run = launcher.indexOf('node "cheesecrypt-tor-proxy-v1.8.mjs"');
    expect(launcher.indexOf('cd /d "%~dp0"')).toBeLessThan(run);
    expect(launcher.indexOf('where node')).toBeLessThan(run);
    expect(launcher.indexOf('>= 18 ? 0 : 1')).toBeLessThan(run);
    expect(launcher.indexOf('if not exist "cheesecrypt-tor-proxy-v1.8.mjs"')).toBeLessThan(run);
    expect(launcher.indexOf('pause >nul')).toBeLessThan(run);
    expect(commands).toContain('if errorlevel 1 goto failed');
    expect(commands).toContain('pause');
  });
});