import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, readLedger } from './run';
import { backupPath, initState } from './stateStore';

describe('command line', () => {
  test('nothing runs without --dry-run', () => {
    expect(() => parseArgs(['--account', 'trader.chz'])).toThrow('Only --dry-run exists');
    expect(() => parseArgs([])).toThrow('Only --dry-run exists');
  });

  test('options are read strictly', () => {
    expect(parseArgs(['--dry-run', '--account', 'trader.chz'])).toEqual({
      dryRun: true, account: 'trader.chz', statePath: 'state.local/state.json', json: false,
    });
    expect(parseArgs(['--json', '--state', 'x.json', '--account', 'a.b', '--dry-run'])).toMatchObject({ json: true, statePath: 'x.json', account: 'a.b' });
    expect(() => parseArgs(['--dry-run'])).toThrow('valid WAX account');
    expect(() => parseArgs(['--dry-run', '--account', 'Not_Valid'])).toThrow('valid WAX account');
    expect(() => parseArgs(['--dry-run', '--account'])).toThrow('needs a value');
    expect(() => parseArgs(['--dry-run', '--account', 'trader.chz', '--live'])).toThrow('Unknown option');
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
