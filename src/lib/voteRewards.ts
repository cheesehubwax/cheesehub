const SECONDS_PER_DAY = 86_400;
const DAYS_PER_YEAR = 365;

export interface VoteRewardRateInput {
  stakedWax: number;
  voterChangeRate: number;
  votersBucketWax: number;
  totalUnpaidVoteshare: number;
  totalChangeRate: number;
  totalLastUpdatedSeconds: number;
  nowSeconds: number;
}

/** Annualises newly accrued vote shares at the current bucket conversion rate.
 * This is a snapshot estimate, not a forecast of inflation or compounded APY.
 * Accrue the global denominator to the same time as the snapshot, as eosio does.
 */
export function estimateVoteRewardRate(input: VoteRewardRateInput): { apr: number; dailyWax: number } | null {
  const { stakedWax, voterChangeRate, votersBucketWax, totalUnpaidVoteshare,
    totalChangeRate, totalLastUpdatedSeconds, nowSeconds } = input;
  if (Object.values(input).some(value => !Number.isFinite(value) || value < 0)
    || stakedWax <= 0 || totalLastUpdatedSeconds <= 0) return null;
  const total = totalUnpaidVoteshare
    + totalChangeRate * Math.max(0, nowSeconds - totalLastUpdatedSeconds);
  if (!Number.isFinite(total) || total <= 0) return null;
  const dailyWax = (voterChangeRate / total) * votersBucketWax * SECONDS_PER_DAY;
  const apr = dailyWax * DAYS_PER_YEAR / stakedWax * 100;
  return Number.isFinite(dailyWax) && Number.isFinite(apr) ? { apr, dailyWax } : null;
}