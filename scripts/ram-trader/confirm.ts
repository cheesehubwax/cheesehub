/**
 * Finds out what happened to a broadcast transaction, using reads only.
 *
 * Exactly one of three answers comes back:
 *  - executed: a history node supplied its actions, and a chain node confirmed
 *    the transaction sits in a block at or below last irreversible;
 *  - absent: its expiry is irreversible and every block it could have entered
 *    was read and does not contain it, so it can never execute;
 *  - unknown: neither is proven yet. The caller keeps the pending marker.
 */

import { blockContains, parseHistoryTransaction, type TraceAction } from './actions';
import { CHAIN_ID, ChainError, parseChainTime, type ChainPost } from './chain';
import type { PendingAction } from './state';

export type Resolution =
  | { outcome: 'executed'; blockNum: number; blockTimeMs: number; actions: TraceAction[] }
  | { outcome: 'absent'; lastIrreversibleBlockTimeMs: number }
  | { outcome: 'unknown'; reason: string };

export interface ConfirmDeps {
  /** Chain reads on one node. */
  post: ChainPost;
  /** Raw history answers for the transaction, one per history node asked; failures omitted. */
  history: (txId: string) => Promise<unknown[]>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (message: string) => void;
}

export interface ConfirmOptions {
  timeoutMs?: number;
  pollMs?: number;
}

const BLOCK_MS = 500;
/** Blocks produced shortly before the transaction was built are read too. */
const WINDOW_MARGIN_MS = 10_000;
const SCAN_BATCH = 6;

interface Irreversible {
  num: number;
  timeMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads are safe to repeat; a load-balanced node can fail one request and answer the next. */
async function read(post: ChainPost, path: string, body: unknown, attempts = 2): Promise<unknown> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await post(path, body);
    } catch (error) {
      if (attempt >= attempts) throw error;
    }
  }
}

async function blockTime(post: ChainPost, blockNum: number): Promise<number> {
  const info = await read(post, 'get_block_info', { block_num: blockNum });
  if (!isRecord(info) || info.block_num !== blockNum) throw new ChainError(`block ${blockNum} could not be read`);
  return parseChainTime(info.timestamp, `block ${blockNum} time`);
}

async function readIrreversible(post: ChainPost): Promise<Irreversible> {
  const info = await post('get_info', {});
  if (!isRecord(info) || info.chain_id !== CHAIN_ID) throw new ChainError('the node is not on WAX mainnet');
  const num = info.last_irreversible_block_num;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num <= 0) throw new ChainError('chain info has no irreversible block');
  const timeMs = typeof info.last_irreversible_block_time === 'string'
    ? parseChainTime(info.last_irreversible_block_time, 'irreversible block time')
    : await blockTime(post, num);
  return { num, timeMs };
}

/** Smallest block number at or below `lib` whose timestamp is at or after `timeMs`. */
async function firstBlockAtOrAfter(post: ChainPost, timeMs: number, lib: Irreversible): Promise<number> {
  if (timeMs > lib.timeMs) throw new ChainError('the block window is not irreversible yet');
  // Blocks are at least half a second apart, so this block is at or before `timeMs`.
  let low = Math.max(1, lib.num - Math.ceil((lib.timeMs - timeMs) / BLOCK_MS));
  let high = lib.num;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (await blockTime(post, middle) >= timeMs) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * Reads every block the transaction could have entered. Valid only once the
 * expiry is irreversible. Returns the block that contains it, or null when
 * the complete window was read and none does.
 */
export async function scanWindow(post: ChainPost, pending: PendingAction, lib: Irreversible): Promise<number | null> {
  if (lib.timeMs <= pending.expiresAtMs) throw new ChainError('the transaction could still execute');
  let next = await firstBlockAtOrAfter(post, pending.createdAtMs - WINDOW_MARGIN_MS, lib);
  for (;;) {
    const numbers: number[] = [];
    for (let index = 0; index < SCAN_BATCH && next + index <= lib.num; index += 1) numbers.push(next + index);
    if (numbers.length === 0) throw new ChainError('the block window ran past the irreversible block');
    const blocks = await Promise.all(numbers.map(async (number) => {
      const block = blockContains(await read(post, 'get_block', { block_num_or_id: number }), pending.txId);
      if (block.blockNum !== number) throw new ChainError(`block ${number} could not be read`);
      return block;
    }));
    for (const block of blocks) {
      if (block.found) return block.blockNum;
      // A transaction cannot enter a block produced after its expiry.
      if (block.blockTimeMs > pending.expiresAtMs) return null;
    }
    next += numbers.length;
  }
}

export async function resolveTransaction(
  deps: ConfirmDeps,
  pending: PendingAction,
  options: ConfirmOptions = {},
): Promise<Resolution> {
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const pollMs = options.pollMs ?? 6_000;
  const deadline = deps.now() + timeoutMs;
  let note = '';
  const say = (message: string): void => {
    if (message !== note) deps.log(message);
    note = message;
  };
  /** Set once the window scan has run; final because the window is irreversible. */
  let scanned: { blockNum: number | null } | null = null;
  let reason = 'the chain could not be read';

  for (;;) {
    try {
      const lib = await readIrreversible(deps.post);
      let waitingForBlock: number | null = null;
      for (const answer of await deps.history(pending.txId)) {
        let found: ReturnType<typeof parseHistoryTransaction>;
        try {
          found = parseHistoryTransaction(answer, pending.txId);
        } catch {
          continue; // A malformed answer from one history node; try the next.
        }
        if (found === null) continue;
        if (found.blockNum > lib.num) {
          waitingForBlock = found.blockNum;
          continue;
        }
        const block = blockContains(await read(deps.post, 'get_block', { block_num_or_id: found.blockNum }), pending.txId);
        if (block.blockNum !== found.blockNum || !block.found) continue; // History and chain disagree; keep looking.
        return { outcome: 'executed', blockNum: block.blockNum, blockTimeMs: block.blockTimeMs, actions: found.actions };
      }

      if (waitingForBlock !== null) {
        reason = `it executed in block ${waitingForBlock}, which is not irreversible yet`;
        say(`  Executed in block ${waitingForBlock}. Waiting until that block can no longer be undone…`);
      } else if (lib.timeMs > pending.expiresAtMs) {
        scanned ??= { blockNum: await scanWindow(deps.post, pending, lib) };
        if (scanned.blockNum === null) return { outcome: 'absent', lastIrreversibleBlockTimeMs: lib.timeMs };
        reason = `it executed in block ${scanned.blockNum}, but no history node has its details yet`;
        say(`  It is in block ${scanned.blockNum}. Waiting for a history node to supply its details…`);
      } else {
        reason = 'it is not on chain yet and has not expired irreversibly';
        say('  Not found yet. Waiting until it is confirmed, or until it can provably never execute…');
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : 'the chain could not be read';
    }
    if (deps.now() + pollMs > deadline) return { outcome: 'unknown', reason };
    await deps.sleep(pollMs);
  }
}
