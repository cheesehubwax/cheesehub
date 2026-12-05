import { describe, expect, it } from 'vitest';
import { estimateVoteRewardRate, type VoteRewardRateInput } from '@/lib/voteRewards';

const snapshot: VoteRewardRateInput = {
  stakedWax: 1_000,
  voterChangeRate: 1,
  votersBucketWax: 100,
  totalUnpaidVoteshare: 86_400_000,
  totalChangeRate: 100,
  totalLastUpdatedSeconds: 1_800_000_000,
  nowSeconds: 1_800_000_000,
};

describe('Vote Rewards estimated APR', () => {
  it('annualises 0.1 WAX/day on 1,000 WAX to 3.65% APR without compounding', () => {
    const rate = estimateVoteRewardRate(snapshot);
    expect(rate?.dailyWax).toBeCloseTo(0.1, 10);
    expect(rate?.apr).toBeCloseTo(3.65, 10);
  });

  it('accrues the global share denominator rather than using its stale stored value', () => {
    const rate = estimateVoteRewardRate({ ...snapshot, nowSeconds: snapshot.nowSeconds + 864_000 });
    expect(rate?.dailyWax).toBeCloseTo(0.05, 10);
    expect(rate?.apr).toBeCloseTo(1.825, 10);
  });

  it('uses no claim-age or claimable-balance input, so claiming does not reset APR', () => {
    expect(estimateVoteRewardRate({ ...snapshot })?.apr).toBeCloseTo(3.65, 10);
    expect(estimateVoteRewardRate({ ...snapshot, voterChangeRate: 2 })?.apr).toBeCloseTo(7.3, 10);
  });

  it('reports zero for a known zero accrual rate', () => {
    expect(estimateVoteRewardRate({ ...snapshot, voterChangeRate: 0 })).toEqual({ apr: 0, dailyWax: 0 });
  });

  it.each([
    { stakedWax: 0 }, { stakedWax: NaN }, { votersBucketWax: NaN },
    { votersBucketWax: -1 }, { totalLastUpdatedSeconds: NaN },
    { totalLastUpdatedSeconds: 0 }, { totalUnpaidVoteshare: 0, totalChangeRate: 0 },
    { voterChangeRate: Infinity }, { totalChangeRate: NaN },
  ])('keeps missing/invalid figures unknown: %j', invalid => {
    expect(estimateVoteRewardRate({ ...snapshot, ...invalid })).toBeNull();
  });
});