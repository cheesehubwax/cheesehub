import { expect, test } from 'bun:test';
import { join } from 'node:path';

test('the trader download matches the tested sources and holds only run-time files', () => {
  const result = Bun.spawnSync(['python3', join(import.meta.dir, 'package-trader.py'), '--check']);
  expect(result.stdout.toString().trim()).toBe('Trader download matches the current sources.');
  expect(result.exitCode).toBe(0);
});
