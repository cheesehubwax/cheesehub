/**
 * RAM/CHEESE trader command line. Stage 3: `--dry-run` only.
 *
 * A dry run reads the chain and the local ledger and prints what the trader
 * would do. It holds no keys, sends nothing, takes no lock and writes no file.
 */

import { existsSync } from 'node:fs';
import { readSnapshot, type ChainSnapshot } from './chain';
import { formatReport, inspect } from './inspect';
import { withReadNode } from './rpc';
import { createInitialState, type TraderState } from './state';
import { backupPath, DEFAULT_STATE_PATH, loadState } from './stateStore';

export interface Options {
  dryRun: boolean;
  account: string;
  statePath: string;
  json: boolean;
}

export const USAGE = [
  'Usage: bun run run.ts --dry-run --account <wax account> [--state <ledger file>] [--json]',
  '',
  '  --dry-run   required: read the chain and show decisions without signing anything',
  '  --account   the WAX account the trader would use',
  `  --state     ledger file (default ${DEFAULT_STATE_PATH})`,
  '  --json      print the full report as JSON',
].join('\n');

const ACCOUNT = /^(?=.{1,12}$)[a-z1-5]+(\.[a-z1-5]+)*$/;

export function parseArgs(args: readonly string[]): Options {
  const options: Options = { dryRun: false, account: '', statePath: DEFAULT_STATE_PATH, json: false };
  const value = (index: number, name: string): string => {
    const next = args[index + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${name} needs a value`);
    return next;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--account') { options.account = value(index, arg); index += 1; }
    else if (arg === '--state') { options.statePath = value(index, arg); index += 1; }
    else throw new Error(`Unknown option ${arg}`);
  }
  if (!options.dryRun) {
    throw new Error('Only --dry-run exists. Live trading and signing are not built yet.');
  }
  if (!ACCOUNT.test(options.account)) throw new Error('--account must be a valid WAX account name');
  return options;
}

/** Reads the ledger without creating one. A missing ledger gives an empty in-memory view. */
export function readLedger(path: string, account: string): { state: TraderState; source: 'file' | 'none' } {
  if (!existsSync(path) && !existsSync(backupPath(path))) {
    return { state: createInitialState(account), source: 'none' };
  }
  return { state: loadState(path, account), source: 'file' };
}

function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const ledger = readLedger(options.statePath, options.account);
  // Keep --json output clean: progress notes from the node check go to stderr.
  const log = console.log;
  if (options.json) console.log = console.error;
  let snapshot: ChainSnapshot;
  let endpoint: string;
  try {
    ({ snapshot, endpoint } = await withReadNode(async (post, node) => ({
      snapshot: await readSnapshot(post, options.account),
      endpoint: node,
    })));
  } finally {
    console.log = log;
  }
  const report = inspect({ state: ledger.state, ledgerSource: ledger.source, snapshot });
  if (options.json) {
    console.log(toJson({ endpoint, ...report }));
    return;
  }
  console.log(formatReport(report));
  console.log(`Read from ${new URL(endpoint).host}.`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message.startsWith('Usage') ? message : `Dry run stopped: ${message}`);
    if (/option|--dry-run|--account|needs a value/.test(message)) console.error(`\n${USAGE}`);
    process.exitCode = 1;
  });
}
