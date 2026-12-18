/**
 * Pure RAM/CHEESE trader policy. No network, filesystem, keys or signing.
 *
 * All token amounts are integer base units: CHEESE has 4 decimals and WAX has
 * 8. Quotes are conservative estimates; the confirmed transaction remains the
 * only authority for bytes received, CHEESE paid and transaction timing.
 */

export const CHEESE_PRECISION = 4;
export const WAX_PRECISION = 8;
export const CHEESE_FACTOR = 10_000n;
export const BPS = 10_000n;

export const BASE_CAPITAL_UNITS = 50_000_000n; // 5,000.0000 CHEESE
export const MAX_BUY_UNITS = 1_000_000n; // 100.0000 CHEESE
export const MIN_ACCUMULATION_BALANCE_UNITS = MAX_BUY_UNITS;
export const CONTRACT_CHEESE_FLOOR_UNITS = 1_000_000n; // 100.0000 CHEESE policy floor
export const PROFIT_TARGET_BPS = 100n; // 1.00%
export const BUY_INTERVAL_MS = 72 * 60 * 60 * 1000;
export const BUY_RETRY_MS = 24 * 60 * 60 * 1000;
export const VOTE_CLAIM_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const NULL_ACCOUNT = 'eosio.null';
export const XCHEESE_ACCOUNT = 'xcheeseliqst';
export const NULL_MEMO = 'RAM trading profit nulled';
export const XCHEESE_MEMO = 'RAM trading profit to xCHEESE liquidity';

// CPU top-up through CHEESEUp: a plain CHEESE transfer to cheesepowerz whose memo names the receiver.
export const POWERUP_ACCOUNT = 'cheesepowerz';
export const POWERUP_UNITS = 100n; // 0.0100 CHEESE, about a day of rented CPU
/**
 * Below this many microseconds of available CPU the trader tops itself up
 * before trading. Three sales at about 1,255 each, a profit split, a vote
 * claim, a buy and the top-up itself measured about 5,000. Sales are not
 * limited per cycle, so the trader checks again between sales.
 */
export const CPU_LOW_US = 6_000n;
/** At most one confirmed top-up in this window. */
export const POWERUP_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export interface RamMarket {
  /** Whole bytes backing the RAM side of eosio::rammarket. */
  ramBytes: bigint;
  /** WAX base units in the quote connector. */
  quoteWaxE8: bigint;
}

export interface PolicyConfig {
  buysEnabled: boolean;
  sellsEnabled: boolean;
  minBuyUnits: bigint;
  maxBuyUnits: bigint;
  buySpreadBps: bigint;
  /** Extra deduction for a conservative quote; never an additional transfer. */
  buySlippageBps: bigint;
  ramNetworkFeeBps: bigint;
  sellSpreadBps: bigint;
  sellHaircutBps: bigint;
  minLiquidReserveWaxE8: bigint;
  reserveBufferBps: bigint;
  minSellBytes: bigint;
  maxSellBytes: bigint;
  /** Deliberately stricter than a lower on-chain minimum. */
  contractCheeseFloorUnits: bigint;
}

export const DEFAULT_POLICY: PolicyConfig = {
  buysEnabled: true,
  sellsEnabled: true,
  minBuyUnits: 10_000n, // 1.0000 CHEESE contract minimum
  maxBuyUnits: MAX_BUY_UNITS,
  buySpreadBps: 50n,
  buySlippageBps: 25n,
  ramNetworkFeeBps: 50n,
  sellSpreadBps: 50n,
  sellHaircutBps: 100n,
  minLiquidReserveWaxE8: 10_000_000_000n, // 100 WAX
  reserveBufferBps: 300n,
  minSellBytes: 1024n,
  maxSellBytes: 10_485_760n,
  contractCheeseFloorUnits: CONTRACT_CHEESE_FLOOR_UNITS,
};

export interface BuyQuote {
  cheeseUnits: bigint;
  /** Conservative gross WAX deducted from ram.chz's liquid balance. */
  grossWaxE8: bigint;
  /** WAX reaching the Bancor quote after spread, slippage and RAM fee. */
  effectiveWaxE8: bigint;
  bytes: bigint;
  liquidAfterWaxE8: bigint;
  requiredLiquidAfterWaxE8: bigint;
}

export interface BuyCycleInput {
  nowMs: number;
  lastBuyAtMs: number | null;
  walletCheeseUnits: bigint;
  liquidWaxE8: bigint;
  waxPerCheeseE8: bigint;
  market: RamMarket;
  lastVoteClaimAtMs: number | null;
  /** Use the live contract cooldown when it exceeds 24 hours. */
  voteClaimCooldownMs?: number;
  config?: PolicyConfig;
}

export type BuyDecision =
  | {
      action: 'buy';
      cheeseUnits: bigint;
      quantity: string;
      quote: BuyQuote;
      nextCheckAtMs: number;
    }
  | { action: 'claim-votes'; nextCheckAtMs: number }
  | {
      action: 'wait';
      reason: 'cooldown' | 'balance' | 'reserve' | 'disabled' | 'invalid-quote';
      nextCheckAtMs: number;
    };

export interface Tranche {
  id: string;
  bytes: bigint;
  /** Remaining cost basis, reduced pro-rata after a confirmed partial sale. */
  costBasisUnits: bigint;
  boughtAtMs: number;
  buyTxId: string;
}

export interface SellQuote {
  bytes: bigint;
  /** Bancor proceeds ram.chz would receive from eosio::sellram, before its 0.5% fee. */
  grossWaxE8: bigint;
  /** Cautious payout (haircut and sell spread both deducted); used for the profit hurdle. */
  payoutUnits: bigint;
  /**
   * Upper bound on the payout (spot value, haircut only, rounded up); used for
   * the contract CHEESE floor. Confirmed sales paid gross / rate * (1 - haircut).
   */
  maxPayoutUnits: bigint;
}

export interface SellCycleInput {
  tranches: readonly Tranche[];
  contractCheesePoolUnits: bigint;
  waxPerCheeseE8: bigint;
  market: RamMarket;
  profitTargetBps?: bigint;
  config?: PolicyConfig;
}

export type SellDecision =
  | {
      action: 'sell';
      trancheId: string;
      bytes: bigint;
      /** Cautious estimate; the confirmed receipt is the only real figure. */
      payoutUnits: bigint;
      /** Most the sale could pay; kept at or below the pool above the CHEESE floor. */
      maxPayoutUnits: bigint;
      costBasisUnits: bigint;
      profitUnits: bigint;
      /** State to persist only after the sale is confirmed on-chain. */
      remainingTranches: Tranche[];
    }
  | {
      action: 'hold';
      reason: 'disabled' | 'empty' | 'not-profitable' | 'pool-floor' | 'minimum-size';
    };

export interface ProfitTransfer {
  to: typeof NULL_ACCOUNT | typeof XCHEESE_ACCOUNT;
  units: bigint;
  quantity: string;
  memo: string;
}

export interface ProfitSplit {
  balanceUnits: bigint;
  retainedUnits: bigint;
  excessUnits: bigint;
  nulledUnits: bigint;
  xcheeseUnits: bigint;
  transfers: ProfitTransfer[];
}

function assertUnits(value: bigint, label: string, allowZero = false): void {
  if (typeof value !== 'bigint' || value < 0n || (!allowZero && value === 0n)) {
    throw new Error(`${label} must be ${allowZero ? 'a non-negative' : 'a positive'} integer`);
  }
}

function assertTime(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be epoch milliseconds`);
}

function assertBps(value: bigint, label: string): void {
  if (value < 0n || value > BPS) throw new Error(`${label} must be between 0 and 10000`);
}

function mulDivFloor(a: bigint, b: bigint, divisor: bigint): bigint {
  return (a * b) / divisor;
}

function mulDivCeil(a: bigint, b: bigint, divisor: bigint): bigint {
  return (a * b + divisor - 1n) / divisor;
}

function takeBpsFloor(value: bigint, bps: bigint): bigint {
  return mulDivFloor(value, BPS - bps, BPS);
}

/** Parse a non-negative fixed-precision chain asset without using floats. */
export function parseAssetUnits(asset: string, symbol: string, precision: number): bigint {
  if (!Number.isInteger(precision) || precision < 0 || precision > 18) throw new Error('Invalid precision');
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = precision === 0
    ? `^(\\d+) ${escaped}$`
    : `^(\\d+)\\.(\\d{${precision}}) ${escaped}$`;
  const match = new RegExp(pattern).exec(asset.trim());
  if (!match) throw new Error(`Invalid ${symbol} asset`);
  const fraction = match[2] ?? '';
  return BigInt(match[1]!) * 10n ** BigInt(precision) + BigInt(fraction || '0');
}

export function formatUnits(units: bigint, symbol: string, precision: number): string {
  assertUnits(units, 'units', true);
  const factor = 10n ** BigInt(precision);
  const whole = units / factor;
  const fraction = units % factor;
  return precision === 0
    ? `${whole} ${symbol}`
    : `${whole}.${fraction.toString().padStart(precision, '0')} ${symbol}`;
}

export function formatCheese(units: bigint): string {
  return formatUnits(units, 'CHEESE', CHEESE_PRECISION);
}

/** Convert a decimal WAX-per-CHEESE rate to WAX base units per whole CHEESE, rounding up. */
export function parseWaxPerCheese(rate: string): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!match) throw new Error('Invalid WAX-per-CHEESE rate');
  const fraction = match[2] ?? '';
  const base = BigInt(match[1]!) * 100_000_000n + BigInt(fraction.slice(0, 8).padEnd(8, '0'));
  const roundedUp = fraction.length > 8 && /[1-9]/.test(fraction.slice(8)) ? 1n : 0n;
  const result = base + roundedUp;
  if (result <= 0n) throw new Error('WAX-per-CHEESE rate must be positive');
  return result;
}

function validateMarket(market: RamMarket): void {
  assertUnits(market.ramBytes, 'RAM market bytes');
  assertUnits(market.quoteWaxE8, 'RAM market WAX');
}

function validateRate(waxPerCheeseE8: bigint): void {
  assertUnits(waxPerCheeseE8, 'WAX-per-CHEESE rate');
}

/**
 * Equal-weight Bancor RAM quote. The buy-side spread, slippage allowance and
 * 0.5% network RAM fee reduce bytes only; grossWaxE8 remains the reserve cost.
 */
export function quoteBuy(
  cheeseUnits: bigint,
  liquidWaxE8: bigint,
  waxPerCheeseE8: bigint,
  market: RamMarket,
  config: PolicyConfig = DEFAULT_POLICY,
): BuyQuote {
  assertUnits(cheeseUnits, 'CHEESE buy');
  assertUnits(liquidWaxE8, 'liquid WAX', true);
  validateRate(waxPerCheeseE8);
  validateMarket(market);
  for (const [bps, label] of [
    [config.buySpreadBps, 'buy spread'],
    [config.buySlippageBps, 'buy slippage'],
    [config.ramNetworkFeeBps, 'RAM fee'],
    [config.reserveBufferBps, 'reserve buffer'],
  ] as const) assertBps(bps, label);

  const grossWaxE8 = mulDivCeil(cheeseUnits, waxPerCheeseE8, CHEESE_FACTOR);
  const afterSpread = takeBpsFloor(grossWaxE8, config.buySpreadBps);
  const afterSlippage = takeBpsFloor(afterSpread, config.buySlippageBps);
  const effectiveWaxE8 = takeBpsFloor(afterSlippage, config.ramNetworkFeeBps);
  const bytes = mulDivFloor(
    market.ramBytes,
    effectiveWaxE8,
    market.quoteWaxE8 + effectiveWaxE8,
  );

  const freeBefore = liquidWaxE8 > config.minLiquidReserveWaxE8
    ? liquidWaxE8 - config.minLiquidReserveWaxE8
    : 0n;
  const reserveBufferE8 = mulDivCeil(freeBefore, config.reserveBufferBps, BPS);
  const requiredLiquidAfterWaxE8 = config.minLiquidReserveWaxE8 + reserveBufferE8;

  return {
    cheeseUnits,
    grossWaxE8,
    effectiveWaxE8,
    bytes,
    liquidAfterWaxE8: liquidWaxE8 - grossWaxE8,
    requiredLiquidAfterWaxE8,
  };
}

export function shouldClaimVotes(
  nowMs: number,
  lastVoteClaimAtMs: number | null,
  cooldownMs = VOTE_CLAIM_INTERVAL_MS,
): boolean {
  assertTime(nowMs, 'now');
  if (!Number.isSafeInteger(cooldownMs) || cooldownMs < VOTE_CLAIM_INTERVAL_MS) {
    throw new Error('Vote claim cooldown must be at least 24 hours');
  }
  if (lastVoteClaimAtMs === null) return true;
  assertTime(lastVoteClaimAtMs, 'last vote claim');
  return nowMs >= lastVoteClaimAtMs + cooldownMs;
}

const RESERVE_TIERS = [
  { minimumWaxE8: 30_000_000_000n, cheeseUnits: 1_000_000n }, // 300 WAX -> 100 CHEESE
  { minimumWaxE8: 20_000_000_000n, cheeseUnits: 500_000n }, // 200 WAX -> 50 CHEESE
  { minimumWaxE8: 15_000_000_000n, cheeseUnits: 250_000n }, // 150 WAX -> 25 CHEESE
  { minimumWaxE8: 11_500_000_000n, cheeseUnits: 150_000n }, // 115 WAX -> 15 CHEESE
] as const;

export function tierForReserve(liquidWaxE8: bigint): bigint | null {
  assertUnits(liquidWaxE8, 'liquid WAX', true);
  return RESERVE_TIERS.find((tier) => liquidWaxE8 >= tier.minimumWaxE8)?.cheeseUnits ?? null;
}

/** A successful claim must be followed by fresh reserves and a fresh plan. */
export function planBuyCycle(input: BuyCycleInput): BuyDecision {
  const config = input.config ?? DEFAULT_POLICY;
  assertTime(input.nowMs, 'now');
  assertUnits(input.walletCheeseUnits, 'wallet CHEESE', true);
  assertUnits(input.liquidWaxE8, 'liquid WAX', true);
  validateRate(input.waxPerCheeseE8);
  validateMarket(input.market);

  if (!config.buysEnabled) return { action: 'wait', reason: 'disabled', nextCheckAtMs: input.nowMs + BUY_RETRY_MS };
  if (input.lastBuyAtMs !== null) {
    assertTime(input.lastBuyAtMs, 'last buy');
    const nextBuyAtMs = input.lastBuyAtMs + BUY_INTERVAL_MS;
    if (input.nowMs < nextBuyAtMs) return { action: 'wait', reason: 'cooldown', nextCheckAtMs: nextBuyAtMs };
  }
  if (input.walletCheeseUnits < MIN_ACCUMULATION_BALANCE_UNITS) {
    return { action: 'wait', reason: 'balance', nextCheckAtMs: input.nowMs + BUY_RETRY_MS };
  }

  // This branch is reachable only when a buy is due and the wallet can fund one.
  if (shouldClaimVotes(input.nowMs, input.lastVoteClaimAtMs, input.voteClaimCooldownMs)) {
    return { action: 'claim-votes', nextCheckAtMs: input.nowMs };
  }

  const tierUnits = tierForReserve(input.liquidWaxE8);
  if (tierUnits === null) return { action: 'wait', reason: 'reserve', nextCheckAtMs: input.nowMs + BUY_RETRY_MS };
  const cheeseUnits = tierUnits < config.maxBuyUnits ? tierUnits : config.maxBuyUnits;
  if (cheeseUnits < config.minBuyUnits || cheeseUnits > input.walletCheeseUnits) {
    return { action: 'wait', reason: 'balance', nextCheckAtMs: input.nowMs + BUY_RETRY_MS };
  }

  const quote = quoteBuy(cheeseUnits, input.liquidWaxE8, input.waxPerCheeseE8, input.market, config);
  if (quote.bytes <= 0n) return { action: 'wait', reason: 'invalid-quote', nextCheckAtMs: input.nowMs + BUY_RETRY_MS };
  if (quote.liquidAfterWaxE8 < quote.requiredLiquidAfterWaxE8) {
    return { action: 'wait', reason: 'reserve', nextCheckAtMs: input.nowMs + BUY_RETRY_MS };
  }

  return {
    action: 'buy',
    cheeseUnits,
    quantity: formatCheese(cheeseUnits),
    quote,
    nextCheckAtMs: input.nowMs + BUY_INTERVAL_MS,
  };
}

/**
 * Sale payout range for WAX proceeds. `lowWaxE8` feeds the cautious figure and
 * `highWaxE8` the upper bound, so rounding and the unapplied sell spread can
 * only make a real sale pay between the two.
 */
export function payoutBounds(
  lowWaxE8: bigint,
  highWaxE8: bigint,
  waxPerCheeseE8: bigint,
  config: PolicyConfig = DEFAULT_POLICY,
): { payoutUnits: bigint; maxPayoutUnits: bigint } {
  assertUnits(lowWaxE8, 'low WAX proceeds', true);
  assertUnits(highWaxE8, 'high WAX proceeds', true);
  if (highWaxE8 < lowWaxE8) throw new Error('high WAX proceeds must not be below the low figure');
  validateRate(waxPerCheeseE8);
  assertBps(config.sellSpreadBps, 'sell spread');
  assertBps(config.sellHaircutBps, 'sell haircut');
  const grossCheeseUnits = mulDivFloor(lowWaxE8, CHEESE_FACTOR, waxPerCheeseE8);
  const afterHaircut = takeBpsFloor(grossCheeseUnits, config.sellHaircutBps);
  const payoutUnits = takeBpsFloor(afterHaircut, config.sellSpreadBps);
  // The supplied rate is rounded up, so one unit less is at or below the true rate.
  const lowestRate = waxPerCheeseE8 > 1n ? waxPerCheeseE8 - 1n : waxPerCheeseE8;
  const highCheeseUnits = mulDivCeil(highWaxE8, CHEESE_FACTOR, lowestRate);
  const maxPayoutUnits = mulDivCeil(highCheeseUnits, BPS - config.sellHaircutBps, BPS);
  return { payoutUnits, maxPayoutUnits };
}

/**
 * Sale quote. Proceeds use the equal-weight Bancor curve for the cautious
 * figure and the (slightly higher) spot value for the upper bound.
 */
export function quoteSell(
  bytes: bigint,
  waxPerCheeseE8: bigint,
  market: RamMarket,
  config: PolicyConfig = DEFAULT_POLICY,
): SellQuote {
  assertUnits(bytes, 'RAM bytes');
  validateRate(waxPerCheeseE8);
  validateMarket(market);
  const grossWaxE8 = mulDivFloor(bytes, market.quoteWaxE8, market.ramBytes + bytes);
  const spotWaxE8 = mulDivCeil(bytes, market.quoteWaxE8, market.ramBytes);
  return { bytes, grossWaxE8, ...payoutBounds(grossWaxE8, spotWaxE8, waxPerCheeseE8, config) };
}

function validateTranches(tranches: readonly Tranche[]): void {
  const ids = new Set<string>();
  for (const tranche of tranches) {
    if (!tranche.id || ids.has(tranche.id)) throw new Error('Tranche IDs must be present and unique');
    ids.add(tranche.id);
    assertUnits(tranche.bytes, `tranche ${tranche.id} bytes`);
    assertUnits(tranche.costBasisUnits, `tranche ${tranche.id} basis`);
    assertTime(tranche.boughtAtMs, `tranche ${tranche.id} time`);
    if (!tranche.buyTxId) throw new Error(`tranche ${tranche.id} needs its confirmed buy transaction ID`);
  }
}

function largestBytesWithinPayout(
  maximumBytes: bigint,
  maximumPayoutUnits: bigint,
  waxPerCheeseE8: bigint,
  market: RamMarket,
  config: PolicyConfig,
): bigint {
  if (quoteSell(maximumBytes, waxPerCheeseE8, market, config).maxPayoutUnits <= maximumPayoutUnits) {
    return maximumBytes;
  }
  let low = 0n; // Always feasible: quoteSell requires positive bytes, so it is not called here.
  let high = maximumBytes; // Known infeasible from the early return above.
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (quoteSell(middle, waxPerCheeseE8, market, config).maxPayoutUnits <= maximumPayoutUnits) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * Cost basis consumed by selling `bytes` of a tranche. A full sale consumes the
 * whole basis; a partial sale rounds up (understating profit, never overstating
 * it) but always leaves at least one base unit on the bytes that remain.
 */
export function costBasisForBytes(
  tranche: Pick<Tranche, 'bytes' | 'costBasisUnits'>,
  bytes: bigint,
): bigint {
  assertUnits(tranche.bytes, 'tranche bytes');
  assertUnits(tranche.costBasisUnits, 'tranche basis');
  assertUnits(bytes, 'sold bytes');
  if (bytes > tranche.bytes) throw new Error('Cannot sell more bytes than the tranche holds');
  if (bytes === tranche.bytes) return tranche.costBasisUnits;
  const rounded = mulDivCeil(tranche.costBasisUnits, bytes, tranche.bytes);
  const ceiling = tranche.costBasisUnits - 1n;
  return rounded < ceiling ? rounded : ceiling;
}

/** FIFO: an unprofitable oldest tranche blocks later tranches. At most one sale is planned. */
export function planSale(input: SellCycleInput): SellDecision {
  const config = input.config ?? DEFAULT_POLICY;
  const targetBps = input.profitTargetBps ?? PROFIT_TARGET_BPS;
  assertBps(targetBps, 'profit target');
  validateTranches(input.tranches);
  assertUnits(input.contractCheesePoolUnits, 'contract CHEESE pool', true);
  validateRate(input.waxPerCheeseE8);
  validateMarket(input.market);
  if (!config.sellsEnabled) return { action: 'hold', reason: 'disabled' };
  const tranche = input.tranches[0];
  if (!tranche) return { action: 'hold', reason: 'empty' };
  const fullQuote = quoteSell(tranche.bytes, input.waxPerCheeseE8, input.market, config);
  const fullRequired = mulDivCeil(tranche.costBasisUnits, BPS + targetBps, BPS);
  if (fullQuote.payoutUnits < fullRequired) return { action: 'hold', reason: 'not-profitable' };

  const maximumPayoutUnits = input.contractCheesePoolUnits > config.contractCheeseFloorUnits
    ? input.contractCheesePoolUnits - config.contractCheeseFloorUnits
    : 0n;
  if (maximumPayoutUnits <= 0n) return { action: 'hold', reason: 'pool-floor' };

  const maximumBytes = tranche.bytes < config.maxSellBytes ? tranche.bytes : config.maxSellBytes;
  const bytes = largestBytesWithinPayout(
    maximumBytes,
    maximumPayoutUnits,
    input.waxPerCheeseE8,
    input.market,
    config,
  );
  if (bytes < config.minSellBytes) return { action: 'hold', reason: 'minimum-size' };

  const quote = quoteSell(bytes, input.waxPerCheeseE8, input.market, config);
  const payoutUnits = quote.payoutUnits;
  const costBasisUnits = costBasisForBytes(tranche, bytes);
  const requiredPayoutUnits = mulDivCeil(costBasisUnits, BPS + targetBps, BPS);
  if (payoutUnits < requiredPayoutUnits || quote.maxPayoutUnits > maximumPayoutUnits) {
    return { action: 'hold', reason: 'pool-floor' };
  }

  const remainingTranches = tranche.bytes === bytes
    ? input.tranches.slice(1).map((item) => ({ ...item }))
    : [
        { ...tranche, bytes: tranche.bytes - bytes, costBasisUnits: tranche.costBasisUnits - costBasisUnits },
        ...input.tranches.slice(1).map((item) => ({ ...item })),
      ];

  return {
    action: 'sell',
    trancheId: tranche.id,
    bytes,
    payoutUnits,
    maxPayoutUnits: quote.maxPayoutUnits,
    costBasisUnits,
    profitUnits: payoutUnits - costBasisUnits,
    remainingTranches,
  };
}

/** Odd base-unit remainders go to eosio.null; zero-value transfers are omitted. */
export function splitExcessProfit(
  balanceUnits: bigint,
  baseCapitalUnits = BASE_CAPITAL_UNITS,
): ProfitSplit {
  assertUnits(balanceUnits, 'wallet CHEESE', true);
  assertUnits(baseCapitalUnits, 'base capital', true);
  const excessUnits = balanceUnits > baseCapitalUnits ? balanceUnits - baseCapitalUnits : 0n;
  const nulledUnits = (excessUnits + 1n) / 2n;
  const xcheeseUnits = excessUnits / 2n;
  const transfers: ProfitTransfer[] = [];
  if (nulledUnits > 0n) transfers.push({
    to: NULL_ACCOUNT,
    units: nulledUnits,
    quantity: formatCheese(nulledUnits),
    memo: NULL_MEMO,
  });
  if (xcheeseUnits > 0n) transfers.push({
    to: XCHEESE_ACCOUNT,
    units: xcheeseUnits,
    quantity: formatCheese(xcheeseUnits),
    memo: XCHEESE_MEMO,
  });
  return {
    balanceUnits,
    retainedUnits: balanceUnits - excessUnits,
    excessUnits,
    nulledUnits,
    xcheeseUnits,
    transfers,
  };
}

/**
 * CHEESE that may be distributed: the wallet excess above working capital, but
 * never more than recorded trading profit that has not been distributed yet.
 * A top-up or any other CHEESE the ledger did not earn is therefore left alone.
 */
export function distributableProfitUnits(
  walletUnits: bigint,
  realisedProfitUnits: bigint,
  distributedUnits: bigint,
  baseCapitalUnits = BASE_CAPITAL_UNITS,
): bigint {
  assertUnits(walletUnits, 'wallet CHEESE', true);
  assertUnits(distributedUnits, 'distributed CHEESE', true);
  assertUnits(baseCapitalUnits, 'base capital', true);
  if (typeof realisedProfitUnits !== 'bigint') throw new Error('realised profit must be an integer');
  const excessUnits = walletUnits > baseCapitalUnits ? walletUnits - baseCapitalUnits : 0n;
  const undistributedUnits = realisedProfitUnits > distributedUnits ? realisedProfitUnits - distributedUnits : 0n;
  return excessUnits < undistributedUnits ? excessUnits : undistributedUnits;
}

export interface PowerupInput {
  nowMs: number;
  /** Microseconds of CPU the account can use right now, as the chain reports it. */
  cpuAvailableUs: bigint;
  /** Block time of the last confirmed top-up. */
  lastPowerupAtMs: number | null;
  walletCheeseUnits: bigint;
}

export type PowerupDecision =
  | { action: 'powerup'; cheeseUnits: bigint }
  | { action: 'none'; reason: 'cpu-ok' | 'balance' }
  | { action: 'none'; reason: 'cooldown'; nextAllowedAtMs: number };

/**
 * Whether the account should rent CPU through CHEESEUp before it trades. The
 * caller only acts on this when a transaction is actually planned, so an idle
 * trader never pays for CPU it will not use.
 */
export function planPowerup(input: PowerupInput): PowerupDecision {
  if (!Number.isSafeInteger(input.nowMs) || input.nowMs < 0) throw new Error('now must be epoch milliseconds');
  if (typeof input.cpuAvailableUs !== 'bigint' || input.cpuAvailableUs < 0n) throw new Error('available CPU must be a non-negative integer');
  assertUnits(input.walletCheeseUnits, 'wallet CHEESE', true);
  if (input.lastPowerupAtMs !== null && (!Number.isSafeInteger(input.lastPowerupAtMs) || input.lastPowerupAtMs < 0)) {
    throw new Error('last top-up must be epoch milliseconds');
  }
  if (input.cpuAvailableUs >= CPU_LOW_US) return { action: 'none', reason: 'cpu-ok' };
  if (input.lastPowerupAtMs !== null && input.nowMs - input.lastPowerupAtMs < POWERUP_COOLDOWN_MS) {
    return { action: 'none', reason: 'cooldown', nextAllowedAtMs: input.lastPowerupAtMs + POWERUP_COOLDOWN_MS };
  }
  if (input.walletCheeseUnits < POWERUP_UNITS) return { action: 'none', reason: 'balance' };
  return { action: 'powerup', cheeseUnits: POWERUP_UNITS };
}
