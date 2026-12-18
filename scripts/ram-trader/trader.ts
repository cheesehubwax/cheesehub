/**
 * One trading cycle. All chain access, signing and sending are injected, so
 * this file decides the order of work and nothing else.
 *
 * Order, each step from a fresh read of the chain:
 *   0. settle any transaction an earlier run left unresolved;
 *   1. check the signing key can do nothing beyond the trader's three actions;
 *      then, only when something below is about to be signed and CPU is low,
 *      rent CPU through CHEESEUp (at most one confirmed top-up per 6 hours);
 *   2. sell every profitable RAM lot, oldest first, for as long as ram.chz can
 *      pay above its CHEESE floor (renting CPU again between sales if it runs low);
 *   3. split recorded trading profit held above working capital;
 *   4. when a buy is due (including after a sale): claim eligible vote rewards,
 *      then buy, but only after all due profit distribution is confirmed.
 *
 * Every transaction follows the same path: sign locally, save its ID to the
 * ledger, send it once, then prove on chain that it executed irreversibly or
 * can never execute. Nothing else is signed until that is settled.
 */

import {
  ActionError, buyActions, checkPermission, claimActions, distributionActions, powerupActions, receiptFromTrace, sellActions,
  type ActionJson, type TraceReceipt,
} from './actions';
import type { ChainSnapshot } from './chain';
import type { Resolution } from './confirm';
import { amount, inspect, plansTransaction, type DryRunReport } from './inspect';
import { POWERUP_COOLDOWN_MS, type BuyDecision } from './policy';
import type { BroadcastResult } from './rpc';
import type { SignedTx } from './signer';
import {
  abandonPending, applyConfirmedBuy, applyConfirmedDistribution, applyConfirmedPowerup, applyConfirmedSale, applyConfirmedVoteClaim,
  applyDeferredBuy, beginPending, type PendingAction, type PendingKind, type TraderState,
} from './state';
import { loadState, saveState } from './stateStore';

/** After a sale that did not go through, sales pause this long (this run only). */
export const SALE_RETRY_MS = 6 * 60 * 60 * 1000;

/** The trader must stop until a person has looked. */
export class StopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StopError';
  }
}

/** Nothing is wrong, but the outcome is not proven yet; the next cycle looks again. */
export class RetryLater extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryLater';
  }
}

export interface TraderDeps {
  account: string;
  permission: string;
  statePath: string;
  /** The signing key's public key in every text form a node may return. */
  keyForms: readonly string[];
  readSnapshot: () => Promise<ChainSnapshot>;
  /** Raw `get_account` answer, for the permission check. */
  readAccount: () => Promise<unknown>;
  sign: (actions: ActionJson[]) => Promise<SignedTx>;
  /** One attempt, never retried, never throws. */
  broadcast: (tx: SignedTx) => Promise<BroadcastResult>;
  resolve: (pending: PendingAction) => Promise<Resolution>;
  log: (message: string) => void;
}

/** Kept in memory for one run of the program; never saved. */
export interface Memory {
  saleRetryAtMs: number;
  /** After a CPU top-up that did not go through, none is tried again before this. */
  powerupRetryAtMs: number;
}

export const newMemory = (): Memory => ({ saleRetryAtMs: 0, powerupRetryAtMs: 0 });

type Outcome = 'executed' | 'absent';

const cheese = (units: bigint): string => amount(units, 4, 'CHEESE');
const bytes = (value: bigint): string => `${amount(value, 0, 'bytes')}`;
const utc = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function describe(receipt: TraceReceipt): string {
  if (receipt.kind === 'buy') return `bought ${bytes(receipt.bytes)} of RAM for ${cheese(receipt.cheeseUnits)}`;
  if (receipt.kind === 'sell') return `sold ${bytes(receipt.bytes)} of RAM for ${cheese(receipt.payoutUnits)}`;
  if (receipt.kind === 'distribute') return `nulled ${cheese(receipt.nulledUnits)} and sent ${cheese(receipt.xcheeseUnits)} to xcheeseliqst`;
  if (receipt.kind === 'powerup') return `rented CPU through CHEESEUp for ${cheese(receipt.cheeseUnits)}`;
  return 'claimed ram.chz vote rewards into its WAX pool';
}

export async function runCycle(deps: TraderDeps, memory: Memory): Promise<string[]> {
  const events: string[] = [];
  let state = loadState(deps.statePath, deps.account);

  /** Proves the pending transaction's outcome and records it. */
  const settle = async (): Promise<Outcome> => {
    const pending = state.pending;
    if (pending === null) throw new StopError('Nothing is pending.');
    const resolution = await deps.resolve(pending);
    if (resolution.outcome === 'unknown') {
      throw new RetryLater(
        `The ${pending.kind} transaction ${pending.txId} has no proven outcome yet (${resolution.reason}). `
        + 'Nothing else will be signed until it does.',
      );
    }
    if (resolution.outcome === 'absent') {
      state = abandonPending(state, pending.txId, resolution.lastIrreversibleBlockTimeMs);
      saveState(deps.statePath, state);
      deps.log(`  The ${pending.kind} did not go through and can never execute. Nothing was spent and nothing was recorded.`);
      events.push(`${pending.kind}:absent`);
      return 'absent';
    }
    let receipt: TraceReceipt;
    try {
      receipt = receiptFromTrace(pending.kind, resolution.actions, deps.account);
    } catch (error) {
      if (!(error instanceof ActionError)) throw error;
      throw new StopError(
        `The ${pending.kind} transaction ${pending.txId} executed, but its result could not be read safely (${error.message}). `
        + 'Nothing was recorded. Compare the transaction on a block explorer with the ledger before running again.',
      );
    }
    const confirmed = { txId: pending.txId, blockTimeMs: resolution.blockTimeMs, irreversible: true as const };
    if (receipt.kind === 'buy') state = applyConfirmedBuy(state, { ...confirmed, cheeseUnits: receipt.cheeseUnits, bytes: receipt.bytes });
    else if (receipt.kind === 'sell') state = applyConfirmedSale(state, { ...confirmed, bytes: receipt.bytes, payoutUnits: receipt.payoutUnits });
    else if (receipt.kind === 'distribute') state = applyConfirmedDistribution(state, { ...confirmed, nulledUnits: receipt.nulledUnits, xcheeseUnits: receipt.xcheeseUnits });
    else if (receipt.kind === 'powerup') state = applyConfirmedPowerup(state, { ...confirmed, cheeseUnits: receipt.cheeseUnits });
    else state = applyConfirmedVoteClaim(state, confirmed);
    saveState(deps.statePath, state);
    deps.log(`  Confirmed and final: ${describe(receipt)}. Transaction ${pending.txId}`);
    events.push(`${pending.kind}:executed`);
    return 'executed';
  };

  /** Sign, record the ID, send once, then settle. */
  const execute = async (kind: PendingKind, actions: ActionJson[]): Promise<Outcome> => {
    const signed = await deps.sign(actions);
    state = beginPending(state, { kind, txId: signed.txId, createdAtMs: signed.createdAtMs, expiresAtMs: signed.expiresAtMs });
    saveState(deps.statePath, state);
    const sent = await deps.broadcast(signed);
    if (sent.status === 'accepted') deps.log(`  Sent. The node accepted transaction ${signed.txId}; confirming it on chain…`);
    else if (sent.status === 'rejected') deps.log(`  The node refused it: ${sent.message}. Proving on chain that it can never execute (a few minutes)…`);
    else deps.log(`  No clear answer from the node (${sent.message}). Not sending again; checking the chain instead…`);
    return settle();
  };

  /** A fresh read of the chain turned into decisions. Stops if the ledger and the account disagree. */
  const look = async (): Promise<DryRunReport> => {
    const report = inspect({ state, ledgerSource: 'file', snapshot: await deps.readSnapshot() });
    if (report.openBytes > report.snapshot.accountFreeRamBytes) {
      throw new StopError(
        `The ledger records ${bytes(report.openBytes)} of RAM but ${deps.account} can only transfer `
        + `${bytes(report.snapshot.accountFreeRamBytes)}. Compare the ledger with the account's history before running again.`,
      );
    }
    return report;
  };

  if (state.pending !== null) {
    deps.log(`An earlier ${state.pending.kind} transaction (${state.pending.txId}) was never settled. Checking the chain before anything else…`);
    await settle();
  }

  checkPermission(await deps.readAccount(), deps.account, deps.permission, deps.keyForms);

  let report = await look();
  deps.log(
    `Chain time ${utc(report.asOfMs)}. Wallet ${cheese(report.snapshot.walletCheeseUnits)}, `
    + `${report.lots.length} RAM lot${report.lots.length === 1 ? '' : 's'} at a cost of ${cheese(report.openCostBasisUnits)}.`,
  );
  const blocked = (): boolean => {
    if (report.blocker === null) return false;
    deps.log(`Waiting: ${report.blocker.message}`);
    events.push('blocked');
    return true;
  };
  if (blocked()) return events;

  /**
   * CPU, only when something is about to be signed. Returns true when the
   * cycle must stop. The ledger allows one confirmed top-up per 6 hours, so
   * calling this again between sales cannot pay twice.
   */
  const topUpIfLow = async (announceRetry: boolean): Promise<boolean> => {
    const topUp = report.powerup!;
    if (topUp.action !== 'powerup' || !plansTransaction(report, report.asOfMs >= memory.saleRetryAtMs)) return false;
    const available = `${amount(report.snapshot.cpuAvailableUs, 0, 'µs')} of CPU available`;
    if (report.asOfMs < memory.powerupRetryAtMs) {
      if (announceRetry) deps.log(`CPU is low (${available}), but the last top-up did not go through. Trying again after ${utc(memory.powerupRetryAtMs)}.`);
      return false;
    }
    deps.log(`CPU is low (${available}). Renting more through CHEESEUp with ${cheese(topUp.cheeseUnits)} before trading.`);
    const outcome = await execute('powerup', powerupActions(deps.account, deps.permission, topUp.cheeseUnits));
    report = await look();
    if (outcome !== 'executed') {
      memory.powerupRetryAtMs = report.asOfMs + POWERUP_COOLDOWN_MS;
      deps.log(`Carrying on without the top-up. If trades are refused for CPU, power up ${deps.account} by hand.`);
    }
    return blocked();
  };
  if (await topUpIfLow(true)) return events;

  // 2. Sales, oldest lot first, with no limit on how many. Each is planned from
  // a fresh read after the previous one is final, so the loop ends by itself:
  // when the oldest lot is no longer profitable, when ram.chz is at its CHEESE
  // floor, when a sale does not go through, or when the ledger holds no RAM
  // (every confirmed sale removes bytes from it).
  for (let sales = 0; ; sales += 1) {
    if (sales > 0 && await topUpIfLow(false)) return events;
    const sale = report.sale;
    if (sale === null || sale.action !== 'sell') break;
    if (report.asOfMs < memory.saleRetryAtMs) {
      deps.log(`A sale looks profitable, but the last one did not go through. Trying again after ${utc(memory.saleRetryAtMs)}.`);
      break;
    }
    deps.log(`Selling ${bytes(sale.bytes)} of RAM: about ${cheese(sale.payoutUnits)} expected against a cost of ${cheese(sale.costBasisUnits)}.`);
    const outcome = await execute('sell', sellActions(deps.account, deps.permission, sale.bytes));
    report = await look();
    if (outcome !== 'executed') {
      memory.saleRetryAtMs = report.asOfMs + SALE_RETRY_MS;
      break;
    }
    if (blocked()) return events;
  }

  // 3. Recorded trading profit above working capital.
  const split = report.distributionNow;
  if (split !== null && split.excessUnits > 0n) {
    deps.log(`Splitting ${cheese(split.excessUnits)} of trading profit: ${cheese(split.nulledUnits)} nulled, ${cheese(split.xcheeseUnits)} to xcheeseliqst.`);
    const outcome = await execute('distribute', distributionActions(deps.account, deps.permission, split));
    report = await look();
    if (blocked()) return events;
    if (outcome !== 'executed') {
      deps.log('Profit distribution did not execute. Leaving the buy due for a later cycle, after distribution succeeds.');
      return events;
    }
    if (report.distributionNow !== null && report.distributionNow.excessUnits > 0n) {
      throw new RetryLater('Profit distribution is still due on the refreshed balances. No buy will be signed until it is cleared.');
    }
  }

  // 4. The buy, when one is due.
  let decision: BuyDecision | { action: 'wait'; reason: 'not-due'; nextCheckAtMs: number } = report.buy!.decision;
  if (decision.action === 'claim-votes') {
    deps.log('A buy is due. Claiming ram.chz vote rewards into its WAX pool first.');
    await execute('claim-votes', claimActions(deps.account, deps.permission));
    report = await look();
    if (blocked()) return events;
    decision = report.buy!.decision;
    // The claim did not register (refused, or already taken by the contract): decide the buy on the fresh figures.
    if (decision.action === 'claim-votes') decision = report.buy!.preview ?? decision;
  }
  if (decision.action === 'buy') {
    deps.log(`Buying RAM with ${cheese(decision.cheeseUnits)}: at least about ${bytes(decision.quote.bytes)} expected.`);
    const outcome = await execute('buy', buyActions(deps.account, deps.permission, decision.cheeseUnits));
    if (outcome === 'executed') {
      deps.log(`Next buy check ${utc(state.nextBuyCheckAtMs!)}.`);
    } else {
      state = applyDeferredBuy(state, report.asOfMs);
      saveState(deps.statePath, state);
      deps.log(`The buy is put off. Next buy check ${utc(state.nextBuyCheckAtMs!)}.`);
      events.push('buy:deferred');
    }
  } else if (decision.action === 'wait' && decision.reason !== 'not-due' && decision.reason !== 'cooldown' && report.buy!.due) {
    state = applyDeferredBuy(state, report.asOfMs);
    saveState(deps.statePath, state);
    deps.log(`No buy this time (${decision.reason}). Next buy check ${utc(state.nextBuyCheckAtMs!)}.`);
    events.push('buy:deferred');
  } else if (decision.action === 'wait') {
    deps.log(`No buy due. Next buy check ${utc(decision.nextCheckAtMs)}.`);
  }
  return events;
}
