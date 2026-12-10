import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrivateKey } from '@wharfkit/antelope';
import { chmodSync } from 'node:fs';
import { parseArgs, readKey, readLedger } from './run';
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
