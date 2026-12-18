/**
 * RAM/CHEESE trader local ledger. Pure: no filesystem, network, keys or signing
 * (see stateStore.ts for disk access).
 *
 * The ledger changes only through the reducers below, and every reducer that
 * records a trade takes a receipt for a transaction that is already
 * irreversible on chain. Quotes and plans are never written here.
 */

import { createHash } from 'node:crypto';
import { BUY_INTERVAL_MS, BUY_RETRY_MS, costBasisForBytes, type Tranche } from './policy';

/** Version 2 added CPU top-ups. Version 1 files are still read and are saved as version 2. */
export const STATE_VERSION = 2;

export class StateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StateError';
  }
}

export type PendingKind = 'buy' | 'sell' | 'distribute' | 'claim-votes' | 'powerup';

/**
 * Write-ahead marker saved before a transaction is broadcast. While it exists
 * nothing else may be signed: the runner must first prove on chain that the
 * transaction became irreversible (apply its receipt) or can never execute
 * (abandonPending).
 */
export interface PendingAction {
  kind: PendingKind;
  txId: string;
  createdAtMs: number;
  /** Transaction expiration; after this no node may include it in a block. */
  expiresAtMs: number;
}

export interface Totals {
  buyCount: number;
  saleCount: number;
  distributionCount: number;
  /** CHEESE paid for RAM across all confirmed buys. */
  boughtUnits: bigint;
  bytesBought: bigint;
  /** CHEESE received across all confirmed sales. */
  soldUnits: bigint;
  bytesSold: bigint;
  /** Cost basis released by confirmed sales. */
  soldCostBasisUnits: bigint;
  nulledUnits: bigint;
  xcheeseUnits: bigint;
  powerupCount: number;
  /** CHEESE paid to CHEESEUp for CPU across all confirmed top-ups. */
  powerupUnits: bigint;
}

export interface TraderState {
  version: typeof STATE_VERSION;
  /** The trading account this ledger belongs to. */
  account: string;
  /** Open RAM lots, oldest first (FIFO). */
  tranches: Tranche[];
  /** Block time of the last confirmed buy; never moved by a deferral. */
  lastSuccessfulBuyAtMs: number | null;
  /** Earliest time to evaluate the next buy: +72h after a buy, +24h after a deferral. */
  nextBuyCheckAtMs: number | null;
  /** Block time of the last confirmed CPU top-up; starts its 6-hour gap. */
  lastPowerupAtMs: number | null;
  pending: PendingAction | null;
  totals: Totals;
  /** Every transaction already recorded, so a receipt can never be applied twice. */
  processedTxIds: string[];
}

interface ConfirmedReceipt {
  txId: string;
  blockTimeMs: number;
  /** Must be literally true: the block is at or below last irreversible. */
  irreversible: true;
}

export interface BuyReceipt extends ConfirmedReceipt {
  /** CHEESE actually paid, from the confirmed transfer. */
  cheeseUnits: bigint;
  /** RAM bytes actually credited, from the confirmed action trace. */
  bytes: bigint;
}

export interface SaleReceipt extends ConfirmedReceipt {
  /** RAM bytes actually sold. */
  bytes: bigint;
  /** CHEESE actually received. */
  payoutUnits: bigint;
}

/** One transaction carrying both profit transfers, so the split is atomic. */
export interface DistributionReceipt extends ConfirmedReceipt {
  nulledUnits: bigint;
  xcheeseUnits: bigint;
}

export type VoteClaimReceipt = ConfirmedReceipt;

export interface PowerupReceipt extends ConfirmedReceipt {
  /** CHEESE actually paid to CHEESEUp. */
  cheeseUnits: bigint;
}

const TX_ID = /^[0-9a-f]{64}$/;
const ACCOUNT = /^(?=.{1,12}$)[a-z1-5]+(\.[a-z1-5]+)*$/;
const PENDING_KINDS: readonly PendingKind[] = ['buy', 'sell', 'distribute', 'claim-votes', 'powerup'];

function fail(message: string): never {
  throw new StateError(message);
}

function checkTime(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${label} must be epoch milliseconds`);
}

function checkCount(value: unknown, label: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${label} must be a non-negative whole number`);
}

function checkUnits(value: unknown, label: string, allowZero = true): asserts value is bigint {
  if (typeof value !== 'bigint' || value < 0n || (!allowZero && value === 0n)) {
    fail(`${label} must be a ${allowZero ? 'non-negative' : 'positive'} integer`);
  }
}

function checkTxId(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !TX_ID.test(value)) fail(`${label} must be a 64-character lowercase hex transaction ID`);
}

function checkAccount(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !ACCOUNT.test(value)) fail('account must be a valid WAX account name');
}

function checkPending(pending: PendingAction): void {
  if (!PENDING_KINDS.includes(pending.kind)) fail('pending kind is not recognised');
  checkTxId(pending.txId, 'pending transaction');
  checkTime(pending.createdAtMs, 'pending created time');
  checkTime(pending.expiresAtMs, 'pending expiry');
  if (pending.expiresAtMs <= pending.createdAtMs) fail('pending expiry must be after its creation');
}

/** Throws unless every field is well formed and the ledger balances exactly. */
export function validateState(state: TraderState): void {
  if (state.version !== STATE_VERSION) fail(`unsupported state version ${String(state.version)}`);
  checkAccount(state.account);

  const processed = new Set<string>();
  for (const txId of state.processedTxIds) {
    checkTxId(txId, 'processed transaction');
    if (processed.has(txId)) fail(`transaction ${txId} is recorded twice`);
    processed.add(txId);
  }

  const totals = state.totals;
  checkCount(totals.buyCount, 'buy count');
  checkCount(totals.saleCount, 'sale count');
  checkCount(totals.distributionCount, 'distribution count');
  checkUnits(totals.boughtUnits, 'bought CHEESE');
  checkUnits(totals.bytesBought, 'bytes bought');
  checkUnits(totals.soldUnits, 'sold CHEESE');
  checkUnits(totals.bytesSold, 'bytes sold');
  checkUnits(totals.soldCostBasisUnits, 'sold cost basis');
  checkUnits(totals.nulledUnits, 'nulled CHEESE');
  checkUnits(totals.xcheeseUnits, 'xCHEESE CHEESE');
  checkCount(totals.powerupCount, 'CPU top-up count');
  checkUnits(totals.powerupUnits, 'CPU top-up CHEESE');

  let openBytes = 0n;
  let openBasis = 0n;
  let previousBoughtAtMs = 0;
  const ids = new Set<string>();
  for (const tranche of state.tranches) {
    checkTxId(tranche.buyTxId, 'tranche buy transaction');
    if (tranche.id !== tranche.buyTxId) fail('tranche ID must be its buy transaction ID');
    if (ids.has(tranche.id)) fail(`tranche ${tranche.id} appears twice`);
    ids.add(tranche.id);
    if (!processed.has(tranche.buyTxId)) fail(`tranche ${tranche.id} has no recorded buy`);
    checkUnits(tranche.bytes, 'tranche bytes', false);
    checkUnits(tranche.costBasisUnits, 'tranche cost basis', false);
    checkTime(tranche.boughtAtMs, 'tranche time');
    if (tranche.boughtAtMs < previousBoughtAtMs) fail('tranches must be oldest first');
    previousBoughtAtMs = tranche.boughtAtMs;
    openBytes += tranche.bytes;
    openBasis += tranche.costBasisUnits;
  }

  if (totals.bytesBought - totals.bytesSold !== openBytes) fail('RAM bytes do not balance against the open tranches');
  if (totals.boughtUnits - totals.soldCostBasisUnits !== openBasis) fail('cost basis does not balance against the open tranches');
  if (state.tranches.length > totals.buyCount) fail('more tranches than recorded buys');
  if (totals.saleCount === 0 && (totals.soldUnits !== 0n || totals.bytesSold !== 0n || totals.soldCostBasisUnits !== 0n)) {
    fail('sale totals exist without a recorded sale');
  }
  if (totals.buyCount === 0 && (totals.boughtUnits !== 0n || totals.bytesBought !== 0n)) {
    fail('buy totals exist without a recorded buy');
  }
  if (totals.nulledUnits < totals.xcheeseUnits || totals.nulledUnits - totals.xcheeseUnits > BigInt(totals.distributionCount)) {
    fail('profit split totals are not a 50/50 split with odd units nulled');
  }
  if (processed.size < totals.buyCount + totals.saleCount + totals.distributionCount + totals.powerupCount) {
    fail('fewer recorded transactions than recorded actions');
  }

  if (state.lastSuccessfulBuyAtMs === null) {
    if (totals.buyCount !== 0) fail('a buy is recorded without its time');
  } else {
    checkTime(state.lastSuccessfulBuyAtMs, 'last successful buy');
    if (totals.buyCount === 0) fail('a buy time is recorded without a buy');
    if (state.lastSuccessfulBuyAtMs < previousBoughtAtMs) fail('last successful buy is older than the newest tranche');
  }
  if (state.nextBuyCheckAtMs !== null) checkTime(state.nextBuyCheckAtMs, 'next buy check');

  if (state.lastPowerupAtMs === null) {
    if (totals.powerupCount !== 0 || totals.powerupUnits !== 0n) fail('a CPU top-up is recorded without its time');
  } else {
    checkTime(state.lastPowerupAtMs, 'last CPU top-up');
    if (totals.powerupCount === 0 || totals.powerupUnits === 0n) fail('a CPU top-up time is recorded without a top-up');
  }

  if (state.pending !== null) {
    checkPending(state.pending);
    if (processed.has(state.pending.txId)) fail('pending transaction is already recorded');
  }
}

export function createInitialState(account: string): TraderState {
  const state: TraderState = {
    version: STATE_VERSION,
    account,
    tranches: [],
    lastSuccessfulBuyAtMs: null,
    nextBuyCheckAtMs: null,
    lastPowerupAtMs: null,
    pending: null,
    totals: {
      buyCount: 0,
      saleCount: 0,
      distributionCount: 0,
      boughtUnits: 0n,
      bytesBought: 0n,
      soldUnits: 0n,
      bytesSold: 0n,
      soldCostBasisUnits: 0n,
      nulledUnits: 0n,
      xcheeseUnits: 0n,
      powerupCount: 0,
      powerupUnits: 0n,
    },
    processedTxIds: [],
  };
  validateState(state);
  return state;
}

function copy(state: TraderState): TraderState {
  return {
    ...state,
    tranches: state.tranches.map((tranche) => ({ ...tranche })),
    pending: state.pending ? { ...state.pending } : null,
    totals: { ...state.totals },
    processedTxIds: [...state.processedTxIds],
  };
}

/** Validates the input, takes a private copy, and records the receipt as processed. */
function begin(state: TraderState, receipt: ConfirmedReceipt, kind: PendingKind): TraderState {
  validateState(state);
  checkTxId(receipt.txId, 'receipt transaction');
  checkTime(receipt.blockTimeMs, 'receipt block time');
  if (receipt.irreversible !== true) fail('only irreversible transactions may be recorded');
  if (state.processedTxIds.includes(receipt.txId)) fail(`transaction ${receipt.txId} is already recorded`);
  if (state.pending !== null && (state.pending.kind !== kind || state.pending.txId !== receipt.txId)) {
    fail(`pending ${state.pending.kind} ${state.pending.txId} must be resolved first`);
  }
  const next = copy(state);
  next.pending = null;
  next.processedTxIds.push(receipt.txId);
  return next;
}

function finish(state: TraderState): TraderState {
  validateState(state);
  return state;
}

/** Time of the next buy evaluation; true when none is scheduled yet. */
export function isBuyCheckDue(state: TraderState, nowMs: number): boolean {
  checkTime(nowMs, 'now');
  return state.nextBuyCheckAtMs === null || nowMs >= state.nextBuyCheckAtMs;
}

/** Realised trading profit so far; negative only if chain payouts fell below cost. */
export function realisedProfitUnits(state: TraderState): bigint {
  return state.totals.soldUnits - state.totals.soldCostBasisUnits;
}

/** Save before broadcasting. Refuses while another transaction is unresolved. */
export function beginPending(state: TraderState, pending: PendingAction): TraderState {
  validateState(state);
  checkPending(pending);
  if (state.pending !== null) fail(`pending ${state.pending.kind} ${state.pending.txId} must be resolved first`);
  if (state.processedTxIds.includes(pending.txId)) fail(`transaction ${pending.txId} is already recorded`);
  const next = copy(state);
  next.pending = { ...pending };
  return finish(next);
}

/**
 * Drop a pending transaction that can never execute. The caller must have
 * confirmed it is absent from the chain and pass the timestamp of the last
 * irreversible block, which has to be past the transaction's expiry.
 */
export function abandonPending(state: TraderState, txId: string, lastIrreversibleBlockTimeMs: number): TraderState {
  validateState(state);
  checkTime(lastIrreversibleBlockTimeMs, 'last irreversible block time');
  if (state.pending === null || state.pending.txId !== txId) fail('no matching pending transaction');
  if (lastIrreversibleBlockTimeMs <= state.pending.expiresAtMs) {
    fail('the pending transaction could still execute; wait until its expiry is irreversible');
  }
  const next = copy(state);
  next.pending = null;
  return finish(next);
}

/** Appends a FIFO tranche from the confirmed amounts and starts the 72-hour timer. */
export function applyConfirmedBuy(state: TraderState, receipt: BuyReceipt): TraderState {
  const next = begin(state, receipt, 'buy');
  checkUnits(receipt.cheeseUnits, 'confirmed CHEESE paid', false);
  checkUnits(receipt.bytes, 'confirmed RAM bytes', false);
  const newest = next.tranches[next.tranches.length - 1];
  const floorMs = Math.max(next.lastSuccessfulBuyAtMs ?? 0, newest?.boughtAtMs ?? 0);
  if (receipt.blockTimeMs < floorMs) fail('a buy cannot be older than the last recorded buy');
  next.tranches.push({
    id: receipt.txId,
    bytes: receipt.bytes,
    costBasisUnits: receipt.cheeseUnits,
    boughtAtMs: receipt.blockTimeMs,
    buyTxId: receipt.txId,
  });
  next.totals.buyCount += 1;
  next.totals.boughtUnits += receipt.cheeseUnits;
  next.totals.bytesBought += receipt.bytes;
  next.lastSuccessfulBuyAtMs = receipt.blockTimeMs;
  next.nextBuyCheckAtMs = receipt.blockTimeMs + BUY_INTERVAL_MS;
  return finish(next);
}

/** A buy that could not proceed: look again in 24 hours, leaving the buy timer untouched. */
export function applyDeferredBuy(state: TraderState, nowMs: number): TraderState {
  validateState(state);
  checkTime(nowMs, 'now');
  if (state.pending !== null) fail(`pending ${state.pending.kind} ${state.pending.txId} must be resolved first`);
  const next = copy(state);
  next.nextBuyCheckAtMs = nowMs + BUY_RETRY_MS;
  return finish(next);
}

/** Releases confirmed bytes oldest-first, keeping the remaining bytes and cost basis. */
export function applyConfirmedSale(state: TraderState, receipt: SaleReceipt): TraderState {
  const next = begin(state, receipt, 'sell');
  checkUnits(receipt.bytes, 'confirmed RAM bytes sold', false);
  checkUnits(receipt.payoutUnits, 'confirmed CHEESE received');
  let remaining = receipt.bytes;
  let releasedBasis = 0n;
  const kept: Tranche[] = [];
  for (const tranche of next.tranches) {
    if (remaining === 0n) {
      kept.push(tranche);
      continue;
    }
    const sold = remaining < tranche.bytes ? remaining : tranche.bytes;
    const basis = costBasisForBytes(tranche, sold);
    releasedBasis += basis;
    remaining -= sold;
    if (sold < tranche.bytes) {
      kept.push({ ...tranche, bytes: tranche.bytes - sold, costBasisUnits: tranche.costBasisUnits - basis });
    }
  }
  if (remaining !== 0n) fail('the sale is larger than the RAM recorded in the ledger');
  next.tranches = kept;
  next.totals.saleCount += 1;
  next.totals.soldUnits += receipt.payoutUnits;
  next.totals.bytesSold += receipt.bytes;
  next.totals.soldCostBasisUnits += releasedBasis;
  // Persist replacement-buy eligibility so a restart cannot lose it.
  next.nextBuyCheckAtMs = receipt.blockTimeMs;
  return finish(next);
}

/** Records one confirmed profit distribution: equal halves, an odd unit to eosio.null. */
export function applyConfirmedDistribution(state: TraderState, receipt: DistributionReceipt): TraderState {
  const next = begin(state, receipt, 'distribute');
  checkUnits(receipt.nulledUnits, 'confirmed CHEESE nulled', false);
  checkUnits(receipt.xcheeseUnits, 'confirmed CHEESE to xCHEESE');
  const difference = receipt.nulledUnits - receipt.xcheeseUnits;
  if (difference !== 0n && difference !== 1n) fail('a distribution must be a 50/50 split with any odd unit nulled');
  next.totals.distributionCount += 1;
  next.totals.nulledUnits += receipt.nulledUnits;
  next.totals.xcheeseUnits += receipt.xcheeseUnits;
  return finish(next);
}

/** A confirmed vote-reward sweep changes no balances here; it only resolves the pending marker. */
export function applyConfirmedVoteClaim(state: TraderState, receipt: VoteClaimReceipt): TraderState {
  return finish(begin(state, receipt, 'claim-votes'));
}

/**
 * A confirmed CPU top-up through CHEESEUp. It is a running cost paid from the
 * wallet: it touches no RAM lot, cost basis or profit figure, and starts the
 * gap before the next top-up.
 */
export function applyConfirmedPowerup(state: TraderState, receipt: PowerupReceipt): TraderState {
  const next = begin(state, receipt, 'powerup');
  checkUnits(receipt.cheeseUnits, 'confirmed CHEESE paid for CPU', false);
  if (next.lastPowerupAtMs !== null && receipt.blockTimeMs < next.lastPowerupAtMs) {
    fail('a CPU top-up cannot be older than the last recorded one');
  }
  next.totals.powerupCount += 1;
  next.totals.powerupUnits += receipt.cheeseUnits;
  next.lastPowerupAtMs = receipt.blockTimeMs;
  return finish(next);
}

// ---------------------------------------------------------------------------
// File format: canonical JSON with integer amounts as decimal strings and a
// SHA-256 checksum that catches truncation, corruption and hand edits.
// ---------------------------------------------------------------------------

const INTEGER = /^(0|[1-9]\d*)$/;

type FileVersion = 1 | typeof STATE_VERSION;

/** File content for a format version. Field order is part of the checksum, so it never changes. */
function body(state: TraderState, version: FileVersion = STATE_VERSION): Record<string, unknown> {
  const t = state.totals;
  const current = version === STATE_VERSION;
  return {
    version,
    account: state.account,
    tranches: state.tranches.map((tranche) => ({
      id: tranche.id,
      bytes: tranche.bytes.toString(),
      costBasisUnits: tranche.costBasisUnits.toString(),
      boughtAtMs: tranche.boughtAtMs,
      buyTxId: tranche.buyTxId,
    })),
    lastSuccessfulBuyAtMs: state.lastSuccessfulBuyAtMs,
    nextBuyCheckAtMs: state.nextBuyCheckAtMs,
    ...(current ? { lastPowerupAtMs: state.lastPowerupAtMs } : {}),
    pending: state.pending === null ? null : {
      kind: state.pending.kind,
      txId: state.pending.txId,
      createdAtMs: state.pending.createdAtMs,
      expiresAtMs: state.pending.expiresAtMs,
    },
    totals: {
      buyCount: t.buyCount,
      saleCount: t.saleCount,
      distributionCount: t.distributionCount,
      boughtUnits: t.boughtUnits.toString(),
      bytesBought: t.bytesBought.toString(),
      soldUnits: t.soldUnits.toString(),
      bytesSold: t.bytesSold.toString(),
      soldCostBasisUnits: t.soldCostBasisUnits.toString(),
      nulledUnits: t.nulledUnits.toString(),
      xcheeseUnits: t.xcheeseUnits.toString(),
      ...(current ? { powerupCount: t.powerupCount, powerupUnits: t.powerupUnits.toString() } : {}),
    },
    processedTxIds: [...state.processedTxIds],
  };
}

function checksum(content: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function serializeState(state: TraderState): string {
  validateState(state);
  const content = body(state);
  return `${JSON.stringify({ ...content, checksum: checksum(content) }, null, 2)}\n`;
}

function object(value: unknown, label: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${label} must be an object`);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!keys.includes(key)) fail(`${label} has an unexpected field "${key}"`);
  for (const key of keys) if (!Object.prototype.hasOwnProperty.call(record, key)) fail(`${label} is missing "${key}"`);
  return record;
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) fail(`${label} must be a list`);
  return value;
}

function integer(value: unknown, label: string): bigint {
  if (typeof value !== 'string' || !INTEGER.test(value)) fail(`${label} must be a whole-number string`);
  return BigInt(value);
}

function nullableTime(value: unknown, label: string): number | null {
  if (value === null) return null;
  checkTime(value, label);
  return value;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string') fail(`${label} must be text`);
  return value;
}

/**
 * Strict decode: unknown fields, wrong types, a bad checksum or a ledger that
 * does not balance all throw. A version 1 file is checked against its own
 * format and checksum, then read as a ledger with no CPU top-ups yet.
 */
export function parseState(source: string): TraderState {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    fail('state file is not valid JSON');
  }
  let fileVersion: FileVersion = STATE_VERSION;
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const version = (raw as Record<string, unknown>).version;
    if (version !== STATE_VERSION && version !== 1) fail(`unsupported state version ${String(version)}`);
    fileVersion = version;
  }
  const current = fileVersion === STATE_VERSION;
  const root = object(raw, 'state', [
    'version', 'account', 'tranches', 'lastSuccessfulBuyAtMs', 'nextBuyCheckAtMs',
    ...(current ? ['lastPowerupAtMs'] : []),
    'pending', 'totals', 'processedTxIds', 'checksum',
  ]);
  const totals = object(root.totals, 'totals', [
    'buyCount', 'saleCount', 'distributionCount', 'boughtUnits', 'bytesBought',
    'soldUnits', 'bytesSold', 'soldCostBasisUnits', 'nulledUnits', 'xcheeseUnits',
    ...(current ? ['powerupCount', 'powerupUnits'] : []),
  ]);
  for (const key of ['buyCount', 'saleCount', 'distributionCount'] as const) checkCount(totals[key], key);
  if (current) checkCount(totals.powerupCount, 'powerupCount');

  let pending: PendingAction | null = null;
  if (root.pending !== null) {
    const item = object(root.pending, 'pending', ['kind', 'txId', 'createdAtMs', 'expiresAtMs']);
    checkTime(item.createdAtMs, 'pending created time');
    checkTime(item.expiresAtMs, 'pending expiry');
    pending = {
      kind: text(item.kind, 'pending kind') as PendingKind,
      txId: text(item.txId, 'pending transaction'),
      createdAtMs: item.createdAtMs,
      expiresAtMs: item.expiresAtMs,
    };
  }

  const state: TraderState = {
    version: STATE_VERSION,
    account: text(root.account, 'account'),
    tranches: list(root.tranches, 'tranches').map((entry) => {
      const item = object(entry, 'tranche', ['id', 'bytes', 'costBasisUnits', 'boughtAtMs', 'buyTxId']);
      checkTime(item.boughtAtMs, 'tranche time');
      return {
        id: text(item.id, 'tranche ID'),
        bytes: integer(item.bytes, 'tranche bytes'),
        costBasisUnits: integer(item.costBasisUnits, 'tranche cost basis'),
        boughtAtMs: item.boughtAtMs,
        buyTxId: text(item.buyTxId, 'tranche buy transaction'),
      };
    }),
    lastSuccessfulBuyAtMs: nullableTime(root.lastSuccessfulBuyAtMs, 'last successful buy'),
    nextBuyCheckAtMs: nullableTime(root.nextBuyCheckAtMs, 'next buy check'),
    lastPowerupAtMs: current ? nullableTime(root.lastPowerupAtMs, 'last CPU top-up') : null,
    pending,
    totals: {
      buyCount: totals.buyCount as number,
      saleCount: totals.saleCount as number,
      distributionCount: totals.distributionCount as number,
      boughtUnits: integer(totals.boughtUnits, 'bought CHEESE'),
      bytesBought: integer(totals.bytesBought, 'bytes bought'),
      soldUnits: integer(totals.soldUnits, 'sold CHEESE'),
      bytesSold: integer(totals.bytesSold, 'bytes sold'),
      soldCostBasisUnits: integer(totals.soldCostBasisUnits, 'sold cost basis'),
      nulledUnits: integer(totals.nulledUnits, 'nulled CHEESE'),
      xcheeseUnits: integer(totals.xcheeseUnits, 'xCHEESE CHEESE'),
      powerupCount: current ? totals.powerupCount as number : 0,
      powerupUnits: current ? integer(totals.powerupUnits, 'CPU top-up CHEESE') : 0n,
    },
    processedTxIds: list(root.processedTxIds, 'processed transactions').map((id) => text(id, 'processed transaction')),
  };
  validateState(state);
  if (!current && state.pending?.kind === 'powerup') fail('a version 1 ledger cannot hold a CPU top-up');
  if (text(root.checksum, 'checksum') !== checksum(body(state, fileVersion))) {
    fail('state checksum does not match; the file was altered or damaged');
  }
  return state;
}
