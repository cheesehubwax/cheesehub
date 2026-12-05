import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useWax } from '@/context/WaxContext';
import { Loader2, Gift } from 'lucide-react';
import { toast } from 'sonner';
import { fetchWithFallback } from '@/lib/fetchWithFallback';
import { cn } from '@/lib/utils';
import { closeWharfkitModals, getTransactPlugins } from '@/lib/wharfKit';
import { resolveEndpoints } from '@/lib/endpointHealth';
import { estimateVoteRewardRate } from '@/lib/voteRewards';

interface VoteRewardsManagerProps {
  onTransactionComplete?: () => void;
  onTransactionSuccess?: (title: string, description: string, txId: string | null) => void;
}

interface GbmGlobalState {
  voters_bucket: number;
  total_unpaid_voteshare: number;
}

export function VoteRewardsManager({ onTransactionComplete, onTransactionSuccess }: VoteRewardsManagerProps) {
  const { session, accountName } = useWax();
  const [isTransacting, setIsTransacting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [hasVoted, setHasVoted] = useState(false);
  const [canClaim, setCanClaim] = useState(false);
  const [nextClaimTime, setNextClaimTime] = useState('');
  const [lastClaimTime, setLastClaimTime] = useState<Date | null>(null);
  const [estimatedRewards, setEstimatedRewards] = useState(0);
  const [stakedAmount, setStakedAmount] = useState(0);
  const [proxyName, setProxyName] = useState('');
  const [producerCount, setProducerCount] = useState(0);
  const [voterUnpaidVoteshare, setVoterUnpaidVoteshare] = useState(0);
  const [voterVoteshareChangeRate, setVoterVoteshareChangeRate] = useState(0);
  const [voterVoteshareLastUpdated, setVoterVoteshareLastUpdated] = useState(0);
  const [globalState, setGlobalState] = useState<GbmGlobalState | null>(null);
  const [rewardRate, setRewardRate] = useState<{
    account: string;
    rate: ReturnType<typeof estimateVoteRewardRate>;
  } | null>(null);
  const currentRewardRate = rewardRate?.account === accountName ? rewardRate.rate : null;
  const tickerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => { if (accountName) fetchVoterData(); }, [accountName]);

  // Real-time reward ticker — updates every second using GBM voteshare formula
  useEffect(() => {
    if (tickerRef.current) clearInterval(tickerRef.current);

    if (!hasVoted || !globalState || (voterUnpaidVoteshare <= 0 && voterVoteshareChangeRate <= 0) || globalState.total_unpaid_voteshare <= 0) {
      setEstimatedRewards(0);
      return;
    }

    const calcReward = () => {
      // GBM voter rewards: (voter_unpaid_voteshare / total_unpaid_voteshare) * voters_bucket
      // Voteshare accrues over time based on change_rate since last update
      const now = Date.now() / 1000;
      const elapsed = Math.max(0, now - voterVoteshareLastUpdated);
      const currentVoteshare = voterUnpaidVoteshare + (voterVoteshareChangeRate * elapsed);
      const voterShare = currentVoteshare / globalState.total_unpaid_voteshare;
      const reward = voterShare * globalState.voters_bucket;
      setEstimatedRewards(Math.max(0, reward));
    };

    calcReward();
    tickerRef.current = setInterval(calcReward, 1000);

    return () => {
      if (tickerRef.current) clearInterval(tickerRef.current);
    };
  }, [hasVoted, globalState, voterUnpaidVoteshare, voterVoteshareChangeRate, voterVoteshareLastUpdated]);

  const fetchVoterData = async () => {
    if (!accountName) return;
    setIsLoading(true);
    setRewardRate(null);
    try {
      const endpoints = await resolveEndpoints('chain-api');
      // Fetch voter info and global state in parallel
      const [voterResponse, globalResponse] = await Promise.all([
        fetchWithFallback(endpoints, '/v1/chain/get_table_rows', {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ code: 'eosio', scope: 'eosio', table: 'voters', lower_bound: accountName, upper_bound: accountName, limit: 1, json: true }),
        }, 3_500),
        fetchWithFallback(endpoints, '/v1/chain/get_table_rows', {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ code: 'eosio', scope: 'eosio', table: 'global', limit: 1, json: true }),
        }, 3_500),
      ]);

      const [voterData, globalData] = await Promise.all([
        voterResponse.json(),
        globalResponse.json(),
      ]);

      // Parse global state
      if (globalData.rows?.length > 0) {
        const g = globalData.rows[0];
        setGlobalState({
          voters_bucket: parseInt(g.voters_bucket || '0') / 100000000, // Convert from integer to WAX
          total_unpaid_voteshare: parseFloat(g.total_unpaid_voteshare || '0'),
        });
      }

      if (voterData.rows?.length > 0) {
        const voter = voterData.rows[0];
        const g = globalData.rows?.[0];
        const globalUpdated = g?.total_unpaid_voteshare_last_updated;
        const globalUpdatedSeconds = typeof globalUpdated === 'string'
          ? Date.parse(globalUpdated + (globalUpdated.endsWith('Z') ? '' : 'Z')) / 1000
          : NaN;
        setRewardRate({
          account: accountName,
          rate: estimateVoteRewardRate({
            stakedWax: Number(voter.staked) / 100000000,
            voterChangeRate: Number(voter.unpaid_voteshare_change_rate),
            votersBucketWax: Number(g?.voters_bucket) / 100000000,
            totalUnpaidVoteshare: Number(g?.total_unpaid_voteshare),
            totalChangeRate: Number(g?.total_voteshare_change_rate),
            totalLastUpdatedSeconds: globalUpdatedSeconds,
            nowSeconds: Date.now() / 1000,
          }),
        });
        const isVoting = (voter.producers?.length > 0) || (voter.proxy && voter.proxy !== '');
        setHasVoted(isVoting);
        setStakedAmount(voter.staked / 100000000);
        setProxyName(voter.proxy || '');
        setProducerCount(voter.producers?.length || 0);
        setVoterUnpaidVoteshare(parseFloat(voter.unpaid_voteshare || '0'));
        setVoterVoteshareChangeRate(parseFloat(voter.unpaid_voteshare_change_rate || '0'));
        const vsLastUpdated = voter.unpaid_voteshare_last_updated;
        if (vsLastUpdated && vsLastUpdated !== '2000-01-01T00:00:00.000') {
          setVoterVoteshareLastUpdated(new Date(vsLastUpdated + (vsLastUpdated.endsWith('Z') ? '' : 'Z')).getTime() / 1000);
        }

        let lastUpdatedTime: Date;
        if (voter.last_claim_time && voter.last_claim_time !== '1970-01-01T00:00:00') {
          lastUpdatedTime = new Date(voter.last_claim_time + 'Z');
        } else {
          lastUpdatedTime = new Date(0);
        }
        setLastClaimTime(lastUpdatedTime);

        const now = new Date();
        const nextClaimDate = new Date(lastUpdatedTime.getTime() + 24 * 60 * 60 * 1000);
        if (lastUpdatedTime.getTime() === 0) {
          setNextClaimTime('Now!');
          setCanClaim(true);
        } else if (now >= nextClaimDate) {
          setNextClaimTime('Now!');
          setCanClaim(true);
        } else {
          const remaining = nextClaimDate.getTime() - now.getTime();
          setNextClaimTime(`${Math.floor(remaining / (1000 * 60 * 60))}h ${Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))}m`);
          setCanClaim(false);
        }
      } else {
        setHasVoted(false);
      }
    } catch (error) {
      toast.error('Failed to load voter info');
    } finally {
      setIsLoading(false);
    }
  };

  // Countdown ticker for next claim time
  useEffect(() => {
    if (!lastClaimTime || lastClaimTime.getTime() === 0 || canClaim) return;

    const updateCountdown = () => {
      const now = new Date();
      const nextClaimDate = new Date(lastClaimTime.getTime() + 24 * 60 * 60 * 1000);
      if (now >= nextClaimDate) {
        setNextClaimTime('Now!');
        setCanClaim(true);
        return;
      }
      const remaining = nextClaimDate.getTime() - now.getTime();
      const hours = Math.floor(remaining / (1000 * 60 * 60));
      const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((remaining % (1000 * 60)) / 1000);
      setNextClaimTime(`${hours}h ${minutes}m ${seconds}s`);
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [lastClaimTime, canClaim]);

  const handleClaimVote = async () => {
    if (!session || !accountName) return;
    setIsTransacting(true);
    try {
      const actions = [{ account: 'eosio', name: 'claimgbmvote', authorization: [session.permissionLevel], data: { owner: accountName } }];
      const result = await session.transact({ actions }, { transactPlugins: getTransactPlugins(session) });
      const txId = result.resolved?.transaction.id?.toString() || null;
      onTransactionSuccess?.('Vote Rewards Claimed!', `Claimed ~${estimatedRewards.toFixed(8)} WAX in voting rewards.`, txId);
      await fetchVoterData();
      onTransactionComplete?.();
    } catch (error: any) {
      closeWharfkitModals();
      const errorMsg = error?.message || 'Failed to claim';
      if (errorMsg.includes('nothing to claim')) toast.error('No vote rewards available');
      else toast.error(errorMsg);
    } finally {
      setIsTransacting(false);
      closeWharfkitModals();
      setTimeout(() => closeWharfkitModals(), 300);
    }
  };

  const formatDate = (date: Date | null): string => {
    if (!date || date.getTime() === 0) return 'Never';
    return date.toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  };

  if (isLoading) return <div className="flex items-center justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-4">
        <Gift className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">Voting Rewards</h3>
      </div>

      {!hasVoted && (
        <div className="p-4 bg-destructive/10 border border-destructive/30 rounded-lg">
          <p className="text-sm text-destructive">You must vote or set a proxy to earn rewards.</p>
        </div>
      )}

      {hasVoted && (
        <>
          {/* Estimated Claimable Reward - prominent display */}
          <div className="p-4 rounded-lg border border-primary/30 bg-primary/5 text-center space-y-1">
            <div className="text-xs text-muted-foreground uppercase tracking-wider">Estimated Claimable</div>
            <div className="text-2xl font-bold text-primary tabular-nums">
              {estimatedRewards.toFixed(8)} <span className="text-base font-medium">WAX</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {canClaim ? 'Ready to claim!' : 'Accruing...'}
            </div>
          </div>

          <div className="p-4 bg-muted/50 rounded-lg space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Last Voter Claim:</span>
              <span className="font-medium">{formatDate(lastClaimTime)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Next Voter Claim:</span>
              <span className={cn("font-medium tabular-nums", nextClaimTime === 'Now!' ? 'text-green-500' : '')}>{nextClaimTime}</span>
            </div>
            {proxyName && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Voting Proxy:</span>
                <span className="font-medium">{proxyName}</span>
              </div>
            )}
            {producerCount > 0 && (
              <div className="text-sm">
                <span className="text-muted-foreground">Voting for:</span>
                <span className="font-medium ml-2">{producerCount} producers</span>
              </div>
            )}
          </div>

          <div className="p-3 bg-muted/30 rounded-lg text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Staked for Voting:</span>
              <span className="font-medium">{stakedAmount.toFixed(8)} WAX</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 border-y border-border py-4 text-center">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Estimated APR</div>
              <div className="text-xl font-bold text-primary tabular-nums">
                {currentRewardRate ? `${currentRewardRate.apr.toFixed(2)}%` : '—'}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Daily estimate</div>
              <div className="text-xl font-bold text-primary tabular-nums break-words">
                {currentRewardRate ? currentRewardRate.dailyWax.toFixed(8) : '—'}
                {currentRewardRate && <span className="text-xs font-medium"> WAX</span>}
              </div>
            </div>
            <p className="col-span-2 text-xs text-muted-foreground">
              {currentRewardRate
                ? 'Annualised at the current reward-pool rate, without compounding. Rates vary; returns are not guaranteed.'
                : 'Reward rate unavailable. Refresh to try again.'}
            </p>
          </div>

          <Button
            onClick={handleClaimVote}
            disabled={isTransacting || !hasVoted || !canClaim}
            className={cn(
              "w-full text-primary-foreground",
              canClaim ? "bg-primary hover:bg-primary/90" : "bg-primary/50 cursor-not-allowed"
            )}
          >
            {isTransacting ? (
              <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Claiming...</>
            ) : (
              <><Gift className="mr-2 h-4 w-4" />Claim Vote Rewards {canClaim && estimatedRewards > 0 ? `(~${estimatedRewards.toFixed(4)} WAX)` : ''}</>
            )}
          </Button>
          <p className="text-xs text-muted-foreground text-center">Rewards are added to your liquid WAX balance.</p>
        </>
      )}

      <Button variant="outline" onClick={fetchVoterData} disabled={isLoading} className="w-full">
        {isLoading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Refreshing...</> : 'Refresh Rewards'}
      </Button>
    </div>
  );
}
