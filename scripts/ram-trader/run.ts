/**
 * RAM/CHEESE trader command line.
 *
 *   --dry-run   read the chain and print what the trader would do (no key, no writes)
 *   --init      create the empty ledger once, before the first live run
 *   --live      trade: sign with the dedicated key, one cycle now and then every hour
 *
 * Live trading signs only with a dedicated permission that is linked to exactly
 * cheeseburger::transfer, eosio::ramtransfer and ram.chz::claimvotes, and whose
 * key exists on no other permission. Anything else stops the program.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { ActionError, PermissionError } from './actions';
import { ChainError, readSnapshot, type ChainSnapshot } from './chain';
import { resolveTransaction } from './confirm';
import { formatReport, inspect } from './inspect';
import { broadcastOnce, fallbackPost, historyAnswers, pickNode, postTo, withReadNode } from './rpc';
import { loadKey, signTransaction, SignerError, type TraderKey } from './signer';
import { createInitialState, StateError, type TraderState } from './state';
import { acquireLock, backupPath, DEFAULT_STATE_PATH, initState, loadState } from './stateStore';
import { newMemory, RetryLater, runCycle, StopError, type Memory, type TraderDeps } from './trader';

export type Mode = 'dry-run' | 'init' | 'live';

export interface Options {
  mode: Mode;
  account: string;
  permission: string;
  statePath: string;
  keyFile: string;
  json: boolean;
  once: boolean;
}

export const DEFAULT_PERMISSION = 'ramtrader';
export const DEFAULT_KEY_FILE = 'key.local';
export const KEY_ENV = 'RAM_TRADER_KEY';
export const CYCLE_MS = 60 * 60 * 1000;
/** After a transaction with no proven outcome yet, look again sooner. */
export const RETRY_MS = 5 * 60 * 1000;

export const USAGE = [
  'Usage:',
  '  bun run run.ts --dry-run --account <account> [--state <file>] [--json]',
  '  bun run run.ts --init    --account <account> [--state <file>]',
  '  bun run run.ts --live    --account <account> [--permission ramtrader] [--key-file key.local] [--state <file>] [--once]',
  '',
  '  --dry-run     read the chain and show decisions without signing anything',
  '  --init        create the empty ledger once, before the first live run',
  '  --live        trade with the dedicated key: one cycle now, then every hour',
  '  --once        with --live: run a single cycle and exit',
  `  --permission  the dedicated trading permission (default ${DEFAULT_PERMISSION}); never owner or active`,
  `  --key-file    file holding only that permission's private key (default ${DEFAULT_KEY_FILE});`,
  `                or set ${KEY_ENV} instead`,
  `  --state       ledger file (default ${DEFAULT_STATE_PATH})`,
  '  --json        with --dry-run: print the full report as JSON',
].join('\n');

const ACCOUNT = /^(?=.{1,12}$)[a-z1-5]+(\.[a-z1-5]+)*$/;

export function parseArgs(args: readonly string[]): Options {
  const options: Options = {
    mode: 'dry-run', account: '', permission: DEFAULT_PERMISSION, statePath: DEFAULT_STATE_PATH,
    keyFile: DEFAULT_KEY_FILE, json: false, once: false,
  };
  const modes = new Set<Mode>();
  const seen = new Set<string>();
  const value = (index: number, name: string): string => {
    const next = args[index + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${name} needs a value`);
    return next;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) throw new Error('Missing option');
    if (seen.has(arg)) throw new Error(`${arg} is given twice`);
    seen.add(arg);
    if (arg === '--dry-run') modes.add('dry-run');
    else if (arg === '--init') modes.add('init');
    else if (arg === '--live') modes.add('live');
    else if (arg === '--json') options.json = true;
    else if (arg === '--once') options.once = true;
    else if (arg === '--account') { options.account = value(index, arg); index += 1; }
    else if (arg === '--permission') { options.permission = value(index, arg); index += 1; }
    else if (arg === '--key-file') { options.keyFile = value(index, arg); index += 1; }
    else if (arg === '--state') { options.statePath = value(index, arg); index += 1; }
    else throw new Error(`Unknown option ${arg}`);
  }
  if (modes.size !== 1) throw new Error('Choose exactly one of --dry-run, --init or --live.');
  const mode = [...modes][0];
  if (mode === undefined) throw new Error('Choose exactly one of --dry-run, --init or --live.');
  options.mode = mode;
  if (!ACCOUNT.test(options.account)) throw new Error('--account must be a valid WAX account name');
  if (!/^[a-z1-5.]{1,12}$/.test(options.permission)) throw new Error('--permission must be a valid permission name');
  if (options.permission === 'owner' || options.permission === 'active') {
    throw new Error('--permission must be the dedicated trading permission, never owner or active');
  }
  if (options.json && options.mode !== 'dry-run') throw new Error('--json works only with --dry-run');
  if (options.once && options.mode !== 'live') throw new Error('--once works only with --live');
  if (seen.has('--key-file') && options.mode !== 'live') throw new Error('--key-file works only with --live');
  return options;
}

/** Reads the ledger without creating one. A missing ledger gives an empty in-memory view. */
export function readLedger(path: string, account: string): { state: TraderState; source: 'file' | 'none' } {
  if (!existsSync(path) && !existsSync(backupPath(path))) {
    return { state: createInitialState(account), source: 'none' };
  }
  return { state: loadState(path, account), source: 'file' };
}

/**
 * The private key, from the environment or a key file. The file must hold
 * nothing but the key and, outside Windows, be readable by its owner only.
 */
export function readKey(path: string, environment: Record<string, string | undefined> = process.env): TraderKey {
  const fromEnv = environment[KEY_ENV];
  if (fromEnv !== undefined && fromEnv.trim() !== '') return loadKey(fromEnv);
  if (!existsSync(path)) {
    throw new SignerError(`No signing key: put the ${DEFAULT_PERMISSION} private key in ${path} (and nothing else), or set ${KEY_ENV}.`);
  }
  if (process.platform !== 'win32' && (statSync(path).mode & 0o077) !== 0) {
    throw new SignerError(`${path} can be read by other users. Run: chmod 600 ${path}`);
  }
  return loadKey(readFileSync(path, 'utf8'));
}

function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2);
}

const stamp = (message: string): void => console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')}  ${message}`);
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function dryRun(options: Options): Promise<void> {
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

function deps(options: Options, key: TraderKey, node: string): TraderDeps {
  const post = postTo(node);
  const verified = new Set<string>();
  return {
    account: options.account,
    permission: options.permission,
    statePath: options.statePath,
    keyForms: key.publicForms,
    readSnapshot: () => readSnapshot(post, options.account),
    readAccount: () => post('get_account', { account_name: options.account }),
    sign: (actions) => signTransaction(post, key, actions, verified),
    broadcast: (tx) => broadcastOnce(node, tx),
    resolve: (pending) => resolveTransaction({
      post: fallbackPost(node),
      history: historyAnswers,
      sleep: wait,
      now: Date.now,
      log: stamp,
    }, pending),
    log: stamp,
  };
}

const failedNodes = new WeakMap<Memory, string>();

export interface CycleRuntime {
  pickNode: (after?: string) => Promise<string>;
  runCycle: typeof runCycle;
  deps: typeof deps;
  log: (message: string) => void;
}

const cycleRuntime: CycleRuntime = {
  pickNode: (after) => pickNode(Date.now, after), runCycle, deps, log: stamp,
};

/** Returns how long to wait before the next cycle. Throws when the trader must stop. */
export async function cycle(options: Options, key: TraderKey, memory: Memory, runtime: CycleRuntime = cycleRuntime): Promise<number> {
  let node: string;
  try {
    node = await runtime.pickNode(failedNodes.get(memory));
  } catch (error) {
    if (!(error instanceof ChainError)) throw error;
    runtime.log('No WAX node is usable right now. Trying again in 5 minutes.');
    return RETRY_MS;
  }
  try {
    await runtime.runCycle(runtime.deps(options, key, node), memory);
    failedNodes.delete(memory);
    return CYCLE_MS;
  } catch (error) {
    if (error instanceof RetryLater) {
      runtime.log(error.message);
      return RETRY_MS;
    }
    if (error instanceof ChainError) {
      failedNodes.set(memory, node);
      runtime.log(`Could not read the chain (${error.message.split('\n')[0]}). Trying another node in 5 minutes; any pending transaction must be settled before signing anything else.`);
      return RETRY_MS;
    }
    throw error;
  }
}

async function live(options: Options): Promise<void> {
  const key = readKey(options.keyFile);
  // Fail before taking the lock if the ledger is missing or damaged.
  loadState(options.statePath, options.account);
  const release = acquireLock(options.statePath);
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    stamp('Stopping after the current step. Press Ctrl+C again only if nothing is being sent.');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    stamp(`RAM/CHEESE trader — LIVE for ${options.account}@${options.permission}. Ledger ${options.statePath}.`);
    const memory = newMemory();
    for (;;) {
      const delay = await cycle(options, key, memory);
      if (options.once || stopping) break;
      stamp(`Next check ${new Date(Date.now() + delay).toISOString().slice(0, 16).replace('T', ' ')} UTC.`);
      const until = Date.now() + delay;
      while (!stopping && Date.now() < until) await wait(Math.min(1_000, until - Date.now()));
      if (stopping) break;
    }
  } finally {
    release();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === 'dry-run') return dryRun(options);
  if (options.mode === 'init') {
    initState(options.statePath, options.account);
    console.log(`Created an empty ledger for ${options.account} at ${options.statePath}. Back up this folder; it is the trader's only record of its RAM lots.`);
    return;
  }
  return live(options);
}

/** Errors whose messages are written by this program and never contain the key. */
const KNOWN = [StopError, PermissionError, StateError, SignerError, ActionError, ChainError];

if (import.meta.main) {
  main().catch((error: unknown) => {
    const known = KNOWN.some((type) => error instanceof type);
    const message = error instanceof Error ? error.message : '';
    const usage = /option|--dry-run|--init|--live|--account|--permission|--once|--json|--key-file|needs a value|given twice/.test(message);
    if (known || usage) console.error(`Trader stopped: ${message}`);
    else console.error('Trader stopped on an unexpected error. Nothing is sent twice: the ledger\'s pending marker is checked on the next start.');
    if (usage && !known) console.error(`\n${USAGE}`);
    process.exitCode = 1;
  });
}
