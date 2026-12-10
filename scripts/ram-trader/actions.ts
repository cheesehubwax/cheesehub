/**
 * What the trader signs and how it reads the outcome back. Pure: no network,
 * disk or keys.
 *
 * - Builders give the exact actions the CHEESERam page signs for a buy, a sale
 *   and a vote claim, plus the two profit transfers and the CHEESEUp CPU top-up.
 * - `checkPermission` refuses any key that could do more than those actions.
 * - Trace readers turn an executed transaction's history into the amounts the
 *   ledger records. They throw on anything they do not recognise, because a
 *   guessed amount would corrupt the cost basis.
 */

import { CHEESE_CONTRACT, RAM_CONTRACT, parseChainTime } from './chain';
import {
  CHEESE_PRECISION, NULL_ACCOUNT, NULL_MEMO, POWERUP_ACCOUNT, XCHEESE_ACCOUNT, XCHEESE_MEMO,
  formatCheese, parseAssetUnits, type ProfitSplit,
} from './policy';
import type { PendingKind } from './state';

export const SYSTEM_CONTRACT = 'eosio';
/** The memo ram.chz requires on a RAM transfer it should buy back. */
export const SELL_MEMO = 'CHEESERam sell';
/** The only actions the trading permission may be linked to. */
export const REQUIRED_LINKS = ['cheeseburger::transfer', 'eosio::ramtransfer', 'ram.chz::claimvotes'] as const;

export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionError';
  }
}

export class PermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

export interface ActionJson {
  account: string;
  name: string;
  authorization: { actor: string; permission: string }[];
  data: Record<string, string>;
}

const NAME = /^(?=.{1,12}$)[a-z1-5]+(\.[a-z1-5]+)*$/;
const TX_ID = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new ActionError(message);
}

function authorization(account: string, permission: string): ActionJson['authorization'] {
  if (!NAME.test(account)) fail('account is not a valid WAX account name');
  if (!NAME.test(permission)) fail('permission is not a valid permission name');
  if (permission === 'owner' || permission === 'active') fail('the trader never signs with owner or active');
  return [{ actor: account, permission }];
}

function positive(value: bigint, label: string): void {
  if (typeof value !== 'bigint' || value <= 0n) fail(`${label} must be a positive integer`);
}

function transfer(account: string, permission: string, to: string, units: bigint, memo: string): ActionJson {
  positive(units, 'CHEESE amount');
  return {
    account: CHEESE_CONTRACT,
    name: 'transfer',
    authorization: authorization(account, permission),
    data: { from: account, to, quantity: formatCheese(units), memo },
  };
}

/** Buy RAM for the trading account itself: an empty memo makes the sender the recipient. */
export function buyActions(account: string, permission: string, cheeseUnits: bigint): ActionJson[] {
  return [transfer(account, permission, RAM_CONTRACT, cheeseUnits, '')];
}

export function sellActions(account: string, permission: string, bytes: bigint): ActionJson[] {
  positive(bytes, 'RAM bytes');
  return [{
    account: SYSTEM_CONTRACT,
    name: 'ramtransfer',
    authorization: authorization(account, permission),
    data: { from: account, to: RAM_CONTRACT, bytes: bytes.toString(), memo: SELL_MEMO },
  }];
}

export function claimActions(account: string, permission: string): ActionJson[] {
  return [{
    account: RAM_CONTRACT,
    name: 'claimvotes',
    authorization: authorization(account, permission),
    data: { caller: account },
  }];
}

/**
 * Rent CPU for the trading account through CHEESEUp: cheesepowerz reads the
 * memo as the receiving account. It is an ordinary CHEESE transfer, so the
 * permission needs no extra link.
 */
export function powerupActions(account: string, permission: string, cheeseUnits: bigint): ActionJson[] {
  return [transfer(account, permission, POWERUP_ACCOUNT, cheeseUnits, account)];
}

/** Both profit transfers in one transaction, so the split happens completely or not at all. */
export function distributionActions(account: string, permission: string, split: ProfitSplit): ActionJson[] {
  const difference = split.nulledUnits - split.xcheeseUnits;
  if (split.nulledUnits <= 0n || split.xcheeseUnits < 0n || (difference !== 0n && difference !== 1n)) {
    fail('a distribution must be a 50/50 split with any odd unit nulled');
  }
  const actions = [transfer(account, permission, NULL_ACCOUNT, split.nulledUnits, NULL_MEMO)];
  if (split.xcheeseUnits > 0n) actions.push(transfer(account, permission, XCHEESE_ACCOUNT, split.xcheeseUnits, XCHEESE_MEMO));
  return actions;
}

// ---------------------------------------------------------------------------
// Permission check
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Throws unless `permission` is a child of active holding only the trader's
 * key, that key appears on no other permission, and the permission is linked
 * to exactly the three actions the trader signs. `keyForms` lists the same
 * public key in every text form a node may return.
 */
export function checkPermission(response: unknown, account: string, permission: string, keyForms: readonly string[]): void {
  const stop = (message: string): never => { throw new PermissionError(message); };
  if (permission === 'owner' || permission === 'active') stop('The trader never signs with owner or active.');
  if (keyForms.length === 0 || keyForms.some((form) => !form)) stop('No public key to check.');
  if (!isRecord(response) || response.account_name !== account || !Array.isArray(response.permissions)) {
    stop(`The node did not return ${account}'s permissions.`);
  }
  const rows = (response as { permissions: unknown[] }).permissions;
  const holdsKey = (row: unknown): boolean => {
    const auth = isRecord(row) && isRecord(row.required_auth) ? row.required_auth : null;
    if (auth === null || !Array.isArray(auth.keys)) return stop('A permission could not be read.');
    return auth.keys.some((entry) => isRecord(entry) && typeof entry.key === 'string' && keyForms.includes(entry.key));
  };
  const row = rows.find((item) => isRecord(item) && item.perm_name === permission);
  if (!isRecord(row)) return stop(`${account} has no "${permission}" permission.`);
  if (row.parent !== 'active') stop(`"${permission}" must sit directly under active.`);
  const auth = row.required_auth as Record<string, unknown>;
  const keys = auth.keys as unknown[];
  const only = keys[0];
  if (!holdsKey(row)) stop(`This key is not the one on "${permission}". Check the key file holds the ${permission} private key.`);
  if (
    auth.threshold !== 1 || keys.length !== 1 || !isRecord(only) || only.weight !== 1 || !holdsKey(row)
    || !Array.isArray(auth.accounts) || auth.accounts.length !== 0
    || !Array.isArray(auth.waits) || auth.waits.length !== 0
  ) {
    stop(`"${permission}" must hold only the trader's key, with weight 1 and threshold 1.`);
  }
  for (const other of rows) {
    if (other !== row && holdsKey(other)) {
      const name = isRecord(other) ? String(other.perm_name) : 'another permission';
      stop(`The trader's key is also on "${name}". Use a key that exists nowhere else.`);
    }
  }
  if (!Array.isArray(row.linked_actions)) {
    stop('This node does not list linked actions, so the permission cannot be verified.');
  }
  const links = (row.linked_actions as unknown[]).map((link) => (
    isRecord(link) && typeof link.account === 'string' && typeof link.action === 'string' && link.action !== ''
      ? `${link.account}::${link.action}`
      : `${isRecord(link) ? String(link.account) : '?'}::*`
  ));
  const extra = links.filter((link) => !(REQUIRED_LINKS as readonly string[]).includes(link));
  const missing = REQUIRED_LINKS.filter((link) => !links.includes(link));
  if (extra.length > 0) stop(`"${permission}" is linked to more than the trader needs: ${extra.join(', ')}.`);
  if (missing.length > 0) stop(`"${permission}" is not linked to ${missing.join(', ')}.`);
}

// ---------------------------------------------------------------------------
// Reading an executed transaction back
// ---------------------------------------------------------------------------

export interface TraceAction {
  account: string;
  name: string;
  /** Accounts that authorised the action. */
  actors: string[];
  data: Record<string, unknown>;
  ordinal: number;
  /** 0 for the actions the transaction itself carries. */
  creatorOrdinal: number;
}

export interface HistoryTransaction {
  blockNum: number;
  blockTimeMs: number;
  actions: TraceAction[];
}

function wholeNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${label} is not a whole number`);
  return value;
}

/**
 * Decode a Hyperion `get_transaction` answer. Returns null while the node has
 * not indexed the transaction. Only each contract's own execution of an action
 * is kept; notification copies delivered to other accounts are dropped.
 */
export function parseHistoryTransaction(response: unknown, txId: string): HistoryTransaction | null {
  if (!TX_ID.test(txId)) fail('transaction ID is malformed');
  if (!isRecord(response)) fail('history answer is not an object');
  if (response.executed !== true) return null;
  if (response.trx_id !== txId) fail('history answered for another transaction');
  if (!Array.isArray(response.actions) || response.actions.length === 0) return null;
  let blockNum: number | null = null;
  let blockTimeMs: number | null = null;
  const actions: TraceAction[] = [];
  for (const entry of response.actions) {
    if (!isRecord(entry) || !isRecord(entry.act)) fail('history action is malformed');
    if (entry.trx_id !== txId) fail('history mixed in another transaction');
    const number = wholeNumber(entry.block_num, 'history block number');
    const timeMs = parseChainTime(entry['@timestamp'] ?? entry.timestamp, 'history action time');
    if (blockNum !== null && (blockNum !== number || blockTimeMs !== timeMs)) fail('history shows the transaction in two blocks');
    blockNum = number;
    blockTimeMs = timeMs;
    const act = entry.act;
    if (typeof act.account !== 'string' || typeof act.name !== 'string' || !isRecord(act.data) || !Array.isArray(act.authorization)) {
      fail('history action is malformed');
    }
    if (!Array.isArray(entry.receipts)) fail('history action has no receipts');
    const executedByContract = entry.receipts.some((receipt) => isRecord(receipt) && receipt.receiver === act.account);
    if (!executedByContract) continue;
    actions.push({
      account: act.account,
      name: act.name,
      actors: act.authorization.map((item) => (isRecord(item) && typeof item.actor === 'string' ? item.actor : fail('history authorisation is malformed'))),
      data: act.data,
      ordinal: wholeNumber(entry.action_ordinal, 'history action ordinal'),
      creatorOrdinal: wholeNumber(entry.creator_action_ordinal, 'history creator ordinal'),
    });
  }
  if (blockNum === null || blockTimeMs === null || actions.length === 0) return null;
  actions.sort((a, b) => a.ordinal - b.ordinal);
  return { blockNum, blockTimeMs, actions };
}

/** Whether a `get_block` answer carries the transaction, and when the block was produced. */
export function blockContains(response: unknown, txId: string): { found: boolean; blockNum: number; blockTimeMs: number } {
  if (!isRecord(response) || !Array.isArray(response.transactions)) fail('block answer is malformed');
  const blockNum = wholeNumber(response.block_num, 'block number');
  const blockTimeMs = parseChainTime(response.timestamp, 'block time');
  let found = false;
  for (const entry of response.transactions) {
    if (!isRecord(entry)) fail('block transaction is malformed');
    const id = typeof entry.trx === 'string' ? entry.trx : isRecord(entry.trx) ? entry.trx.id : undefined;
    if (typeof id !== 'string') fail('block transaction has no ID');
    if (id !== txId) continue;
    if (entry.status !== 'executed') fail(`the transaction is in block ${blockNum} with status "${String(entry.status)}"`);
    found = true;
  }
  return { found, blockNum, blockTimeMs };
}

export type TraceReceipt =
  | { kind: 'buy'; cheeseUnits: bigint; bytes: bigint }
  | { kind: 'sell'; bytes: bigint; payoutUnits: bigint }
  | { kind: 'distribute'; nulledUnits: bigint; xcheeseUnits: bigint }
  | { kind: 'claim-votes' }
  | { kind: 'powerup'; cheeseUnits: bigint };

function text(data: Record<string, unknown>, key: string, label: string): string {
  const value = data[key];
  if (typeof value !== 'string') fail(`${label} has no "${key}"`);
  return value;
}

/** A whole positive count given as a digit string or a JSON number. */
function count(data: Record<string, unknown>, key: string, label: string): bigint {
  const value = data[key];
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return BigInt(value);
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return BigInt(value);
  return fail(`${label} "${key}" is not a positive whole number`);
}

function cheese(data: Record<string, unknown>, key: string, label: string): bigint {
  try {
    return parseAssetUnits(text(data, key, label), 'CHEESE', CHEESE_PRECISION);
  } catch (error) {
    if (error instanceof ActionError) throw error;
    return fail(`${label} "${key}" is not a CHEESE amount`);
  }
}

const is = (action: TraceAction, account: string, name: string): boolean => action.account === account && action.name === name;

function single<T>(items: T[], label: string): T {
  if (items.length !== 1) fail(`expected exactly one ${label}, found ${items.length}`);
  return items[0]!;
}

function rootActions(actions: readonly TraceAction[], account: string): TraceAction[] {
  const roots = actions.filter((action) => action.creatorOrdinal === 0);
  if (roots.length === 0) fail('the transaction has no signed actions');
  for (const root of roots) {
    if (root.actors.length !== 1 || root.actors[0] !== account) fail(`a signed action was not authorised by ${account} alone`);
  }
  return roots;
}

function isTransfer(action: TraceAction, account: string, to: string, memo: string): boolean {
  return is(action, CHEESE_CONTRACT, 'transfer') && action.data.from === account && action.data.to === to && action.data.memo === memo;
}

/**
 * The confirmed amounts of one of the trader's own transactions. Everything is
 * taken from the chain's record, never from the plan that led to it.
 */
export function receiptFromTrace(kind: PendingKind, actions: readonly TraceAction[], account: string): TraceReceipt {
  const roots = rootActions(actions, account);
  const cheeseToAccount = actions.filter((action) => is(action, CHEESE_CONTRACT, 'transfer') && action.data.to === account);
  const ramToAccount = actions.filter((action) => is(action, SYSTEM_CONTRACT, 'ramtransfer') && action.data.to === account);

  if (kind === 'buy') {
    const root = single(roots, 'signed action');
    if (!isTransfer(root, account, RAM_CONTRACT, '')) fail('the signed action is not a CHEESE payment to ram.chz');
    if (cheeseToAccount.length > 0) fail('CHEESE came back during the buy; the real cost is unclear');
    const bought = single(
      actions.filter((action) => is(action, SYSTEM_CONTRACT, 'logbuyram')
        && action.data.payer === RAM_CONTRACT && action.data.receiver === account
        && action.actors.length === 1 && action.actors[0] === SYSTEM_CONTRACT),
      'RAM purchase record',
    );
    const bytes = count(bought.data, 'bytes', 'RAM purchase record');
    return { kind, cheeseUnits: cheese(root.data, 'quantity', 'CHEESE payment'), bytes };
  }

  if (kind === 'sell') {
    const root = single(roots, 'signed action');
    if (!is(root, SYSTEM_CONTRACT, 'ramtransfer') || root.data.from !== account || root.data.to !== RAM_CONTRACT || root.data.memo !== SELL_MEMO) {
      fail('the signed action is not a RAM sale to ram.chz');
    }
    if (ramToAccount.length > 0) fail('RAM came back during the sale; the amount sold is unclear');
    const bytes = count(root.data, 'bytes', 'RAM transfer');
    const payout = single(cheeseToAccount, 'CHEESE payout');
    if (payout.data.from !== RAM_CONTRACT || !payout.actors.includes(RAM_CONTRACT)) fail('the CHEESE payout did not come from ram.chz');
    const payoutUnits = cheese(payout.data, 'quantity', 'CHEESE payout');
    const record = single(actions.filter((action) => is(action, RAM_CONTRACT, 'logsell') && action.data.seller === account), 'sale record');
    if (count(record.data, 'bytes_sold', 'sale record') !== bytes || cheese(record.data, 'cheese_paid', 'sale record') !== payoutUnits) {
      fail('the sale record disagrees with the RAM sent or the CHEESE received');
    }
    return { kind, bytes, payoutUnits };
  }

  if (kind === 'distribute') {
    if (roots.length > 2) fail('a distribution carries at most two transfers');
    const [first, second] = roots;
    if (!isTransfer(first!, account, NULL_ACCOUNT, NULL_MEMO)) fail('the first transfer is not the nulled half');
    if (second !== undefined && !isTransfer(second, account, XCHEESE_ACCOUNT, XCHEESE_MEMO)) fail('the second transfer is not the xCHEESE half');
    const nulledUnits = cheese(first!.data, 'quantity', 'nulled transfer');
    const xcheeseUnits = second === undefined ? 0n : cheese(second.data, 'quantity', 'xCHEESE transfer');
    const difference = nulledUnits - xcheeseUnits;
    if (nulledUnits <= 0n || (difference !== 0n && difference !== 1n)) fail('the distribution is not a 50/50 split with any odd unit nulled');
    return { kind, nulledUnits, xcheeseUnits };
  }

  if (kind === 'powerup') {
    const root = single(roots, 'signed action');
    if (!isTransfer(root, account, POWERUP_ACCOUNT, account)) fail('the signed action is not a CHEESEUp payment for this account');
    if (cheeseToAccount.length > 0) fail('CHEESE came back during the CPU top-up; the real cost is unclear');
    const cheeseUnits = cheese(root.data, 'quantity', 'CHEESEUp payment');
    const record = single(
      actions.filter((action) => is(action, POWERUP_ACCOUNT, 'logpowerup') && action.data.sender === account
        && action.actors.length === 1 && action.actors[0] === POWERUP_ACCOUNT),
      'CHEESEUp record',
    );
    if (record.data.recipient !== account || cheese(record.data, 'cheese_sent', 'CHEESEUp record') !== cheeseUnits) {
      fail('the CHEESEUp record disagrees with the payment');
    }
    single(
      actions.filter((action) => is(action, SYSTEM_CONTRACT, 'powerup')
        && action.data.payer === POWERUP_ACCOUNT && action.data.receiver === account
        && action.actors.length === 1 && action.actors[0] === POWERUP_ACCOUNT),
      'system powerup for this account',
    );
    return { kind, cheeseUnits };
  }

  if (kind !== 'claim-votes') fail('the transaction kind is not recognised');
  const root = single(roots, 'signed action');
  if (!is(root, RAM_CONTRACT, 'claimvotes') || root.data.caller !== account) fail('the signed action is not a vote claim');
  return { kind: 'claim-votes' };
}
