import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyConfirmedBuy, createInitialState, serializeState, StateError } from './state';
import { acquireLock, backupPath, initState, loadState, lockPath, saveState } from './stateStore';

const NOW = 1_800_000_000_000;
const ACCOUNT = 'ramtrader.gm';
const tx = (n: number) => n.toString(16).padStart(64, '0');
const bought = (n: number) => {
  let state = createInitialState(ACCOUNT);
  for (let i = 1; i <= n; i += 1) {
    state = applyConfirmedBuy(state, {
      txId: tx(i), blockTimeMs: NOW + i * 1000, irreversible: true, cheeseUnits: 1_000_000n, bytes: 300_000n,
    });
  }
  return state;
};

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ram-trader-'));
  path = join(dir, 'nested', 'state.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ledger file', () => {
  test('a missing ledger is an error, never a silent fresh start', () => {
    expect(() => loadState(path, ACCOUNT)).toThrow('does not exist');
    expect(existsSync(path)).toBe(false);
    expect(() => saveState(path, bought(1))).toThrow('does not exist');
    expect(existsSync(path)).toBe(false);
  });

  test('init creates an empty ledger once and refuses to replace one', () => {
    expect(initState(path, ACCOUNT)).toEqual(createInitialState(ACCOUNT));
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    saveState(path, bought(1));
    expect(() => initState(path, ACCOUNT)).toThrow('refusing to replace');
    expect(loadState(path, ACCOUNT)).toEqual(bought(1));
  });

  test('saves read back exactly, keep the previous version and leave no temporary files', () => {
    initState(path, ACCOUNT);
    saveState(path, bought(1));
    saveState(path, bought(2));
    expect(loadState(path, ACCOUNT)).toEqual(bought(2));
    expect(readFileSync(backupPath(path), 'utf8')).toBe(serializeState(bought(1)));
    expect(readdirSync(join(dir, 'nested')).sort()).toEqual(['state.json', 'state.json.bak']);
  });

  test('a damaged ledger halts and is left byte-for-byte untouched', () => {
    initState(path, ACCOUNT);
    saveState(path, bought(1));
    saveState(path, bought(2));
    const damaged = readFileSync(path, 'utf8').slice(0, 200);
    writeFileSync(path, damaged);
    expect(() => loadState(path, ACCOUNT)).toThrow(StateError);
    expect(() => saveState(path, bought(3))).toThrow('cannot be trusted');
    expect(readFileSync(path, 'utf8')).toBe(damaged);
    expect(readFileSync(backupPath(path), 'utf8')).toBe(serializeState(bought(1)));
  });

  test('a ledger lost while a backup exists is not recreated', () => {
    initState(path, ACCOUNT);
    saveState(path, bought(1));
    rmSync(path);
    expect(() => loadState(path, ACCOUNT)).toThrow('Do not start over');
    expect(() => initState(path, ACCOUNT)).toThrow('refusing to replace');
  });

  test('a ledger for another account is refused', () => {
    initState(path, ACCOUNT);
    expect(() => loadState(path, 'someoneelse')).toThrow('belongs to ramtrader.gm');
    const other = createInitialState('someoneelse');
    expect(() => saveState(path, other)).toThrow('belongs to ramtrader.gm');
  });

  test('an invalid ledger is never written', () => {
    initState(path, ACCOUNT);
    const broken = bought(1);
    broken.totals.bytesBought += 1n;
    expect(() => saveState(path, broken)).toThrow(StateError);
    expect(loadState(path, ACCOUNT)).toEqual(createInitialState(ACCOUNT));
  });
});

describe('single-runner lock', () => {
  test('a second runner is refused until the first releases', () => {
    const release = acquireLock(path);
    expect(() => acquireLock(path)).toThrow('Another trader');
    release();
    release();
    expect(existsSync(lockPath(path))).toBe(false);
    acquireLock(path)();
  });

  test('a lock left by a stopped runner needs a manual check', () => {
    initState(path, ACCOUNT);
    writeFileSync(lockPath(path), '2147483646\n');
    expect(() => acquireLock(path)).toThrow('no longer running');
    writeFileSync(lockPath(path), 'garbage');
    expect(() => acquireLock(path)).toThrow('no longer running');
    expect(readFileSync(lockPath(path), 'utf8')).toBe('garbage');
  });
});
