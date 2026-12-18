/**
 * Dry-run inspection: turns a chain snapshot and the local ledger into the
 * decisions the trader would take. Pure: no network, no disk, no keys, and it
 * never changes the ledger it is given.
 */

import {
  rateDeviationBps, toPolicyConfig, voteClaimCooldownMs, type ChainSnapshot,
} from './chain';
import {
  BASE_CAPITAL_UNITS, BPS, CPU_LOW_US, POWERUP_UNITS, PROFIT_TARGET_BPS,
  distributableProfitUnits, planBuyCycle, planPowerup, planSale, quoteSell, splitExcessProfit,
  type BuyDecision, type PolicyConfig, type PowerupDecision, type ProfitSplit, type SellDecision,
} from './policy';
import { isBuyCheckDue, realisedProfitUnits, validateState, type TraderState } from './state';

export type Blocker =
  | { kind: 'pending'; message: string }
  | { kind: 'rate'; message: string };

export interface LotView {
  id: string;
  boughtAtMs: number;
  bytes: bigint;
  costBasisUnits: bigint;
  /** Cautious payout if the whole lot were sold now; null when it is too large or small to quote as one sale. */
  payoutUnits: bigint | null;
  /** Payout needed to clear the profit hurdle. */
  requiredPayoutUnits: bigint;
}

export interface BuyView {
  /** False while the ledger's next-check time is still ahead. */
  due: boolean;
  /** What the trader would do right now. */
  decision: BuyDecision | { action: 'wait'; reason: 'not-due'; nextCheckAtMs: number };
  /** After a vote claim, or once a buy is due: the buy at today's figures. Estimates only. */
  preview: BuyDecision | null;
}

export interface DryRunReport {
  asOfMs: number;
  headBlockNum: number;
  account: string;
  ledgerSource: 'file' | 'none';
  snapshot: ChainSnapshot;
  policy: PolicyConfig;
  rateDeviationBps: bigint;
  blocker: Blocker | null;
  warnings: string[];
  lots: LotView[];
  openBytes: bigint;
  openCostBasisUnits: bigint;
  /** Sum of the quotable lots' cautious payouts; null when any lot could not be quoted. */
  openValueUnits: bigint | null;
  realisedProfitUnits: bigint;
  sale: SellDecision | null;
  distributionNow: ProfitSplit | null;
  /** The split if the planned sale paid its cautious estimate. */
  distributionAfterSale: ProfitSplit | null;
  buy: BuyView | null;
  /** Whether CPU is low enough to top up through CHEESEUp. Acted on only when `plansTransaction` is true. */
  powerup: PowerupDecision | null;
}

/**
 * Whether this report plans anything that has to be signed. `salesAllowed` is
 * false while the live trader is pausing sales after one that failed.
 */
export function plansTransaction(report: DryRunReport, salesAllowed = true): boolean {
  if (report.blocker !== null) return false;
  if (salesAllowed && report.sale?.action === 'sell') return true;
  if (report.distributionNow !== null && report.distributionNow.excessUnits > 0n) return true;
  const decision = report.buy?.decision;
  return decision?.action === 'buy' || decision?.action === 'claim-votes';
}

export interface DryRunInput {
  state: TraderState;
  ledgerSource: 'file' | 'none';
  snapshot: ChainSnapshot;
}

export function inspect(input: DryRunInput): DryRunReport {
  const { state, snapshot } = input;
  validateState(state);
  if (state.account !== snapshot.account) throw new Error(`The ledger belongs to ${state.account}, not ${snapshot.account}`);

  const nowMs = snapshot.headBlockTimeMs;
  const policy = toPolicyConfig(snapshot.contract);
  const rate = snapshot.rate.waxPerCheeseE8;
  const deviation = rateDeviationBps(rate, snapshot.contract.referenceRateE8);
  const warnings: string[] = [];

  let blocker: Blocker | null = null;
  if (state.pending !== null) {
    blocker = {
      kind: 'pending',
      message: `An earlier ${state.pending.kind} transaction (${state.pending.txId}) has no confirmed outcome. `
        + 'Nothing else may be decided until it is found on chain or proven expired.',
    };
  } else if (deviation > snapshot.contract.maxDeviationBps) {
    blocker = {
      kind: 'rate',
      message: 'The live CHEESE rate has drifted further from the contract\'s reference rate than it allows, '
        + 'so the contract would not trade at this price.',
    };
  }

  const lots: LotView[] = state.tranches.map((tranche) => ({
    id: tranche.id,
    boughtAtMs: tranche.boughtAtMs,
    bytes: tranche.bytes,
    costBasisUnits: tranche.costBasisUnits,
    payoutUnits: quoteSell(tranche.bytes, rate, snapshot.market, policy).payoutUnits,
    requiredPayoutUnits: (tranche.costBasisUnits * (BPS + PROFIT_TARGET_BPS) + BPS - 1n) / BPS,
  }));
  const openBytes = lots.reduce((sum, lot) => sum + lot.bytes, 0n);
  const openCostBasisUnits = lots.reduce((sum, lot) => sum + lot.costBasisUnits, 0n);
  const openValueUnits = lots.reduce<bigint | null>(
    (sum, lot) => (sum === null || lot.payoutUnits === null ? null : sum + lot.payoutUnits), 0n,
  );

  if (openBytes > snapshot.accountFreeRamBytes) {
    warnings.push(
      `The ledger records ${openBytes} bytes of RAM but the account can only transfer ${snapshot.accountFreeRamBytes}. `
      + 'Compare the ledger with the account\'s history before trading.',
    );
  }
  if (snapshot.votes.claimPending) {
    warnings.push('ram.chz reports a vote claim still in progress; a new claim may be refused until it clears.');
  }
  if (input.ledgerSource === 'none') {
    warnings.push('No ledger file was found, so this is a first-run view with no recorded RAM. Nothing was created.');
  }

  let sale: SellDecision | null = null;
  let distributionNow: ProfitSplit | null = null;
  let distributionAfterSale: ProfitSplit | null = null;
  let buy: BuyView | null = null;
  let powerup: PowerupDecision | null = null;

  if (blocker === null) {
    powerup = planPowerup({
      nowMs,
      cpuAvailableUs: snapshot.cpuAvailableUs,
      lastPowerupAtMs: state.lastPowerupAtMs,
      walletCheeseUnits: snapshot.walletCheeseUnits,
    });
    sale = planSale({
      tranches: state.tranches,
      contractCheesePoolUnits: snapshot.cheesePoolUnits,
      waxPerCheeseE8: rate,
      market: snapshot.market,
      config: policy,
    });
    if (sale.action === 'sell' && sale.bytes > snapshot.accountFreeRamBytes) {
      warnings.push('The planned sale is larger than the RAM the account can transfer, so the chain would refuse it.');
    }

    // Only recorded, undistributed trading profit is ever split; other CHEESE above
    // working capital (a top-up, say) stays in the wallet.
    const realised = realisedProfitUnits(state);
    const distributed = state.totals.nulledUnits + state.totals.xcheeseUnits;
    const splitOf = (walletUnits: bigint, profitUnits: bigint): ProfitSplit => splitExcessProfit(
      BASE_CAPITAL_UNITS + distributableProfitUnits(walletUnits, profitUnits, distributed, BASE_CAPITAL_UNITS),
      BASE_CAPITAL_UNITS,
    );
    distributionNow = splitOf(snapshot.walletCheeseUnits, realised);
    if (sale.action === 'sell') {
      distributionAfterSale = splitOf(snapshot.walletCheeseUnits + sale.payoutUnits, realised + sale.profitUnits);
    }
    const walletExcess = snapshot.walletCheeseUnits > BASE_CAPITAL_UNITS ? snapshot.walletCheeseUnits - BASE_CAPITAL_UNITS : 0n;
    if (walletExcess > distributionNow.excessUnits) {
      warnings.push(
        `The wallet holds ${amount(walletExcess - distributionNow.excessUnits, 4, 'CHEESE')} above working capital that the ledger `
        + 'did not record as trading profit. It is treated as a top-up and left alone.',
      );
    }

    const buyInput = {
      nowMs,
      walletCheeseUnits: snapshot.walletCheeseUnits,
      liquidWaxE8: snapshot.liquidWaxE8,
      waxPerCheeseE8: rate,
      market: snapshot.market,
      voteClaimCooldownMs: voteClaimCooldownMs(snapshot.contract),
      config: policy,
    };
    const due = isBuyCheckDue(state, nowMs);
    const live = planBuyCycle({
      ...buyInput,
      // The persisted schedule includes the confirmed-sale exception as well
      // as normal 72-hour buys and 24-hour deferred retries.
      lastBuyAtMs: due ? null : state.lastSuccessfulBuyAtMs,
      lastVoteClaimAtMs: snapshot.votes.lastClaimAtMs,
    });
    const decision: BuyView['decision'] = !due && state.nextBuyCheckAtMs !== null
      ? { action: 'wait', reason: 'not-due', nextCheckAtMs: state.nextBuyCheckAtMs }
      : live;
    // Today's figures as if a buy were due and any vote claim had just completed.
    // Claimed rewards only add to the reserve, so this never overstates the buy.
    const preview = decision.action === 'buy'
      ? null
      : planBuyCycle({ ...buyInput, lastBuyAtMs: null, lastVoteClaimAtMs: nowMs });
    buy = { due, decision, preview };
  }

  return {
    asOfMs: nowMs,
    headBlockNum: snapshot.headBlockNum,
    account: snapshot.account,
    ledgerSource: input.ledgerSource,
    snapshot,
    policy,
    rateDeviationBps: deviation,
    blocker,
    warnings,
    lots,
    openBytes,
    openCostBasisUnits,
    openValueUnits,
    realisedProfitUnits: realisedProfitUnits(state),
    sale,
    distributionNow,
    distributionAfterSale,
    buy,
    powerup,
  };
}

// ---------------------------------------------------------------------------
// Text report
// ---------------------------------------------------------------------------

function grouped(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function amount(units: bigint, precision: number, symbol: string): string {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const factor = 10n ** BigInt(precision);
  const whole = grouped((absolute / factor).toString());
  const fraction = precision === 0 ? '' : `.${(absolute % factor).toString().padStart(precision, '0')}`;
  return `${negative ? '-' : ''}${whole}${fraction} ${symbol}`;
}

const cheese = (units: bigint): string => amount(units, 4, 'CHEESE');
const wax = (units: bigint): string => amount(units, 8, 'WAX');
const bytes = (value: bigint): string => `${grouped(value.toString())} bytes`;
const cpu = (microseconds: bigint): string => `${grouped(microseconds.toString())} µs`;
const percent = (bpsValue: bigint): string => `${(Number(bpsValue) / 100).toFixed(2)}%`;

function utc(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function span(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${rest}m`;
  return `${rest}m`;
}

function when(ms: number, nowMs: number): string {
  return ms <= nowMs ? `${utc(ms)} (${span(nowMs - ms)} ago)` : `${utc(ms)} (in ${span(ms - nowMs)})`;
}

/** Gain or loss of `value` against `basis`, in basis points rounded toward zero. */
function changeBps(value: bigint, basis: bigint): string {
  if (basis <= 0n) return 'n/a';
  const change = ((value - basis) * 10_000n) / basis;
  return `${change >= 0n ? '+' : ''}${(Number(change) / 100).toFixed(2)}%`;
}

const WAIT_REASONS: Record<string, string> = {
  cooldown: 'the 72 hours since the last buy have not passed',
  balance: 'the wallet holds less than the 100 CHEESE needed to keep buying',
  reserve: 'ram.chz does not hold enough liquid WAX for a buy that keeps its reserve safe',
  disabled: 'buying is switched off in the ram.chz contract',
  'invalid-quote': 'the quote would return no RAM',
  'not-due': 'the next buy check is not due yet',
};

const HOLD_REASONS: Record<string, string> = {
  disabled: 'selling is switched off in the ram.chz contract',
  empty: 'the ledger holds no RAM',
  'not-profitable': 'the oldest lot has not reached the 1% profit hurdle (lots sell oldest first)',
  'pool-floor': 'a sale would take the ram.chz CHEESE pool below its 100 CHEESE floor',
  'minimum-size': 'the amount that fits the CHEESE pool is below the contract\'s minimum sale',
};

function buyLines(decision: BuyDecision, nowMs: number, lead: string): string[] {
  if (decision.action === 'buy') {
    return [
      `${lead}BUY ${decision.quantity} of RAM`,
      `     at least about ${bytes(decision.quote.bytes)} expected`,
      `     takes up to ${wax(decision.quote.grossWaxE8)} from ram.chz, leaving ${wax(decision.quote.liquidAfterWaxE8)}`
        + ` (must stay at or above ${wax(decision.quote.requiredLiquidAfterWaxE8)})`,
      `     next buy check ${when(decision.nextCheckAtMs, nowMs)}`,
    ];
  }
  if (decision.action === 'claim-votes') {
    return [`${lead}CLAIM ram.chz vote rewards first, then read the chain again and decide the buy`];
  }
  return [
    `${lead}WAIT — ${WAIT_REASONS[decision.reason] ?? decision.reason}`,
    `     next check ${when(decision.nextCheckAtMs, nowMs)}`,
  ];
}

export function formatReport(report: DryRunReport, maxLots = 10): string {
  const { snapshot: chain, asOfMs: now } = report;
  const lines: string[] = [];
  const add = (...items: string[]): void => { lines.push(...(items.length > 0 ? items : [''])); };
  const row = (label: string, value: string): void => { add(`  ${label.padEnd(26)}${value}`); };

  add('RAM/CHEESE trader — DRY RUN. Nothing is signed, sent or saved.');
  add();
  row('Chain time', `${utc(now)}, block ${grouped(report.headBlockNum.toString())}`);
  row('Account', report.account);
  row('Ledger', report.ledgerSource === 'file' ? 'loaded' : 'none found (first-run view)');

  add();
  add('ON CHAIN NOW');
  row('Wallet', cheese(chain.walletCheeseUnits));
  row('Transferable RAM', bytes(chain.accountFreeRamBytes));
  row('CPU available', `${cpu(chain.cpuAvailableUs)} (tops up through CHEESEUp below ${cpu(CPU_LOW_US)}, only before a transaction)`);
  row('ram.chz liquid WAX', `${wax(chain.liquidWaxE8)} (contract floor ${wax(chain.contract.minLiquidReserveWaxE8)})`);
  row('ram.chz CHEESE pool', `${cheese(chain.cheesePoolUnits)} (trader keeps ${cheese(report.policy.contractCheeseFloorUnits)} in it)`);
  row('CHEESE rate', `${wax(chain.rate.waxPerCheeseE8)} per CHEESE (Alcor pool ${chain.rate.poolId})`);
  row('Drift from reference', `${percent(report.rateDeviationBps)} of ${percent(chain.contract.maxDeviationBps)} allowed`);
  row('RAM price', `${wax((chain.market.quoteWaxE8 * 1024n) / chain.market.ramBytes)} per KB`);
  row('Contract', `buying ${chain.contract.enabled ? 'on' : 'OFF'}, selling ${chain.contract.sellEnabled ? 'on' : 'OFF'}`);
  row('Last vote claim', chain.votes.lastClaimAtMs === null ? 'never' : when(chain.votes.lastClaimAtMs, now));
  if (chain.votes.claimableWaxApprox !== null) {
    row('Vote rewards waiting', `about ${chain.votes.claimableWaxApprox.toFixed(2)} WAX (rough estimate)`);
  }

  add();
  add('LEDGER');
  row('Open lots', `${report.lots.length} holding ${bytes(report.openBytes)}`);
  row('Cost basis', cheese(report.openCostBasisUnits));
  if (report.lots.length > 0 && report.openValueUnits !== null) {
    row('Sale value now', `${cheese(report.openValueUnits)} (${changeBps(report.openValueUnits, report.openCostBasisUnits)}, cautious estimate)`);
  }
  row('Realised profit', cheese(report.realisedProfitUnits));
  if (report.lots.length > 0) {
    add();
    add('  Oldest lots (sold in this order)');
    for (const lot of report.lots.slice(0, maxLots)) {
      const value = lot.payoutUnits === null ? 'no quote' : `${cheese(lot.payoutUnits)} (${changeBps(lot.payoutUnits, lot.costBasisUnits)})`;
      add(`    ${utc(lot.boughtAtMs).slice(0, 10)}  ${bytes(lot.bytes).padStart(18)}  cost ${cheese(lot.costBasisUnits)}  now ${value}  sells at ${cheese(lot.requiredPayoutUnits)}`);
    }
    if (report.lots.length > maxLots) add(`    … and ${report.lots.length - maxLots} newer lots`);
  }

  add();
  add('WHAT THE TRADER WOULD DO');
  if (report.blocker !== null) {
    add(`  STOP — ${report.blocker.message}`);
  } else {
    const sale = report.sale!;
    const topUp = report.powerup!;
    if (plansTransaction(report)) {
      if (topUp.action === 'powerup') {
        add(`  0. TOP UP CPU first — send ${cheese(POWERUP_UNITS)} to CHEESEUp (cheesepowerz) for ${report.account}`);
      } else if (topUp.reason === 'cooldown') {
        add(`  0. CPU IS LOW, but the last top-up was under 6 hours ago; the next is allowed ${when(topUp.nextAllowedAtMs, now)}`);
      } else if (topUp.reason === 'balance') {
        add('  0. CPU IS LOW, but the wallet cannot pay for a top-up');
      }
    }
    if (sale.action === 'sell') {
      add(`  1. SELL ${bytes(sale.bytes)} from the oldest lot`);
      add(`     pays about ${cheese(sale.payoutUnits)} (at most ${cheese(sale.maxPayoutUnits)}) against a cost of ${cheese(sale.costBasisUnits)}`);
      add(`     estimated profit ${cheese(sale.profitUnits)} (${changeBps(sale.payoutUnits, sale.costBasisUnits)})`);
    } else {
      add(`  1. HOLD the RAM — ${HOLD_REASONS[sale.reason] ?? sale.reason}`);
    }

    const split = report.distributionAfterSale ?? report.distributionNow!;
    const suffix = report.distributionAfterSale ? ' after that sale (estimate)' : '';
    if (split.excessUnits === 0n) {
      add(`  2. NO PROFIT SPLIT${suffix} — no undistributed trading profit above ${cheese(BASE_CAPITAL_UNITS)}`);
    } else {
      add(`  2. SPLIT ${cheese(split.excessUnits)} of trading profit${suffix}`);
      for (const transfer of split.transfers) add(`     ${cheese(transfer.units)} to ${transfer.to}`);
    }

    const buy = report.buy!;
    add(...buyLines(buy.decision as BuyDecision, now, '  3. '));
    if (buy.preview !== null) {
      const lead = buy.decision.action === 'claim-votes'
        ? '     Then, at today\'s figures: '
        : '     If a buy were due now: ';
      add(...buyLines(buy.preview, now, lead));
    }
  }

  if (report.warnings.length > 0) {
    add();
    add('CHECK');
    for (const warning of report.warnings) add(`  ! ${warning}`);
  }
  add();
  add('Figures are estimates from one moment on chain. The contract decides the real amounts.');
  return lines.join('\n');
}
