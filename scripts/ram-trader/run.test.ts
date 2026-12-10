import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrivateKey } from '@wharfkit/antelope';
import { chmodSync } from 'node:fs';
import { CYCLE_MS, cycle, parseArgs, readKey, readLedger, RETRY_MS, type CycleRuntime } from './run';
import { ChainError } from './chain';
import { PermissionError } from './actions';
import { loadKey } from './signer';
import { newMemory, RetryLater, StopError } from './trader';
import { backupPath, initState } from './stateStore';

describe('command line', () => {
  test('exactly one mode must be chosen', () => {
    expect(() => parseArgs(['--account', 'trader.chz'])).toThrow('exactly one of');
    expect(() => parseArgs([])).toThrow('exactly one of');
    expect(() => parseArgs(['--dry-run', '--live', '--account', 'trader.chz'])).toThrow('exactly one of');
  });

  test('live mode never accepts owner or active, and rejects options from other modes', () => {
    expect(parseArgs(['--live', '--account', 'rambo.chz'])).toEqual({
      mode: 'live', account: 'rambo.chz', permission: 'ramtrader', statePath: 'state.local/state.json',
      keyFile: 'key.local', json: false, once: false,
    });
    expect(() => parseArgs(['--live', '--account', 'rambo.chz', '--permission', 'active'])).toThrow('never owner or active');
    expect(() => parseArgs(['--live', '--account', 'rambo.chz', '--permission', 'owner'])).toThrow('never owner or active');
    expect(() => parseArgs(['--live', '--account', 'rambo.chz', '--json'])).toThrow('only with --dry-run');
    expect(() => parseArgs(['--dry-run', '--account', 'rambo.chz', '--once'])).toThrow('only with --live');
    expect(() => parseArgs(['--dry-run', '--account', 'rambo.chz', '--key-file', 'k'])).toThrow('only with --live');
    expect(() => parseArgs(['--live', '--live', '--account', 'rambo.chz'])).toThrow('given twice');
  });

  test('options are read strictly', () => {
    expect(parseArgs(['--dry-run', '--account', 'trader.chz'])).toEqual({
      mode: 'dry-run', account: 'trader.chz', permission: 'ramtrader', statePath: 'state.local/state.json',
      keyFile: 'key.local', json: false, once: false,
    });
    expect(parseArgs(['--json', '--state', 'x.json', '--account', 'a.b', '--dry-run'])).toMatchObject({ json: true, statePath: 'x.json', account: 'a.b' });
    expect(() => parseArgs(['--dry-run'])).toThrow('valid WAX account');
    expect(() => parseArgs(['--dry-run', '--account', 'Not_Valid'])).toThrow('valid WAX account');
    expect(() => parseArgs(['--dry-run', '--account'])).toThrow('needs a value');
    expect(() => parseArgs(['--dry-run', '--account', 'trader.chz', '--force'])).toThrow('Unknown option');
  });
});

describe('live cycle recovery', () => {
  const options = parseArgs(['--live', '--account', 'rambo.chz']);
  const key = loadKey(String(PrivateKey.generate('K1')));
  const runtime = (overrides: Partial<CycleRuntime>): CycleRuntime => ({
    pickNode: async () => 'https://api.waxsweden.org',
    deps: () => { throw new Error('deps must be supplied before executing'); },
    runCycle: async () => [], log: () => {}, ...overrides,
  });

  test('a live read disconnect waits exactly five minutes and selects another node next time', async () => {
    const memory = newMemory();
    const after: (string | undefined)[] = [];
    const logs: string[] = [];
    let attempts = 0;
    const rt = runtime({
      pickNode: async (previous) => { after.push(previous); return previous ? 'https://wax.eosusa.io' : 'https://api.waxsweden.org'; },
      // The fake executor below does not need chain dependencies.
      deps: () => ({}) as ReturnType<CycleRuntime['deps']>,
      runCycle: async () => { attempts += 1; if (attempts === 1) throw new ChainError('get_account connection failed or timed out'); return []; },
      log: (message) => logs.push(message),
    });
    expect(await cycle(options, key, memory, rt)).toBe(300_000);
    expect(await cycle(options, key, memory, rt)).toBe(CYCLE_MS);
    expect(await cycle(options, key, memory, rt)).toBe(CYCLE_MS);
    expect(after).toEqual([undefined, 'https://api.waxsweden.org', undefined]);
    expect(logs[0]).toContain('pending transaction must be settled');
    expect(logs[0]).not.toContain('Nothing new was signed');
  });

  test('an all-node outage delays the live check without executing a trade', async () => {
    let executed = false;
    const rt = runtime({ pickNode: async () => { throw new ChainError('all down'); }, runCycle: async () => { executed = true; return []; } });
    expect(await cycle(options, key, newMemory(), rt)).toBe(RETRY_MS);
    expect(executed).toBe(false);
  });

  test('unproven transactions wait five minutes but permission, ledger and unexpected failures still stop', async () => {
    const rt = runtime({ deps: () => ({}) as ReturnType<CycleRuntime['deps']>, runCycle: async () => { throw new RetryLater('pending'); } });
    expect(await cycle(options, key, newMemory(), rt)).toBe(300_000);
    for (const error of [new PermissionError('wrong key'), new StopError('unsafe ledger'), new Error('unexpected')]) {
      rt.runCycle = async () => { throw error; };
      await expect(cycle(options, key, newMemory(), rt)).rejects.toBe(error);
    }
    rt.pickNode = async () => { throw new Error('programming error'); };
    await expect(cycle(options, key, newMemory(), rt)).rejects.toThrow('programming error');
  });
});

describe('signing key', () => {
  test('read from a private key file, or the environment', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ram-trader-key-'));
    const path = join(dir, 'key.local');
    const secret = String(PrivateKey.generate('K1'));
    expect(() => readKey(path, {})).toThrow('No signing key');
    writeFileSync(path, `${secret}\n`);
    if (process.platform !== 'win32') {
      chmodSync(path, 0o644);
      expect(() => readKey(path, {})).toThrow('chmod 600');
      chmodSync(path, 0o600);
    }
    const fromFile = readKey(path, {});
    expect(fromFile.publicForms).toContain(String(PrivateKey.from(secret).toPublic()));
    expect(readKey(join(dir, 'missing'), { RAM_TRADER_KEY: secret }).publicForms).toEqual(fromFile.publicForms);
  });
});

describe('ledger for a dry run', () => {
  test('a missing ledger gives an empty view and creates no file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ram-trader-'));
    const path = join(dir, 'state.json');
    const ledger = readLedger(path, 'trader.chz');
    expect(ledger.source).toBe('none');
    expect(ledger.state.tranches).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  test('an existing ledger is loaded untouched; a damaged or backup-only one stops the run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ram-trader-'));
    const path = join(dir, 'state.json');
    initState(path, 'trader.chz');
    expect(readLedger(path, 'trader.chz').source).toBe('file');
    expect(() => readLedger(path, 'other.chz')).toThrow('belongs to trader.chz');
    expect(readdirSync(dir)).toEqual(['state.json']);

    writeFileSync(path, '{ damaged');
    expect(() => readLedger(path, 'trader.chz')).toThrow('cannot be trusted');

    const lost = mkdtempSync(join(tmpdir(), 'ram-trader-'));
    const lostPath = join(lost, 'state.json');
    writeFileSync(backupPath(lostPath), 'backup');
    expect(() => readLedger(lostPath, 'trader.chz')).toThrow('Do not start over');
    expect(existsSync(lostPath)).toBe(false);
  });
});
