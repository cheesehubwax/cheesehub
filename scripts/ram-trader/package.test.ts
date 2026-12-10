import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('the trader download matches the tested sources and holds only run-time files', () => {
  const result = Bun.spawnSync(['python3', join(import.meta.dir, 'package-trader.py'), '--check']);
  expect(result.stdout.toString().trim()).toBe('Trader download matches the current sources.');
  expect(result.exitCode).toBe(0);
});

test('the Windows launcher only installs locked dependencies and starts live trading', () => {
  const lines = readFileSync(join(import.meta.dir, 'start-trader.bat'), 'utf8').split(/\r?\n/);
  // Every command that runs Bun. Creating a ledger or a key is never the launcher's job.
  expect(lines.filter((line) => /^\s*(call\s+)?bun\b/i.test(line))).toEqual([
    'call bun install --frozen-lockfile',
    'call bun run.ts --live --account "%ACCOUNT%"',
  ]);
  expect(lines.some((line) => /^\s*(del|erase|rd|rmdir|move|copy|ren)\b/i.test(line))).toBe(false);
});
