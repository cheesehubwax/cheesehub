import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowsClockwise, Warning } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useProtocolReserves } from '@/hooks/useProtocolReserves';
import { useReservesHistory } from '@/hooks/useReservesHistory';
import { totalExcludingOwnTokens } from '@/lib/protocolReserves';
import { ReserveAccountDetail } from './ReserveAccountDetail';
import { ReserveAccountRow } from './ReserveAccountRow';
import { ReservesOverview } from './ReservesOverview';
import { ShareBars } from './ShareBars';
import { DEFAULT_RANGE, METRICS, RANGES, accountSeries, overviewSeries, trimRange, type MetricKey, type RangeKey } from './series';
import { fmtBytes, fmtQty, fmtUsd, fmtWax } from './format';

/** Admin-only: what the protocol accounts hold right now, valued in WAX. */
export function ProtocolReservesTab({ autoRefresh }: { autoRefresh: boolean }) {
  const { data, isLoading, isError, isFetching, refetch } = useProtocolReserves(true, autoRefresh);
  const history = useReservesHistory(true);
  const [params, setParams] = useSearchParams();

  const range: RangeKey = RANGES.find((r) => r.key === params.get('range'))?.key ?? DEFAULT_RANGE;
  const metric: MetricKey = METRICS.find((m) => m.key === params.get('metric'))?.key ?? 'total';
  const wanted = params.get('account') ?? '';
  const set = (key: string, value: string, fallback: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (value === fallback) next.delete(key); else next.set(key, value);
    return next;
  }, { replace: true });

  const allPoints = history.data?.points;
  const points = useMemo(() => trimRange(allPoints ?? [], range), [allPoints, range]);
  const combined = useMemo(() => overviewSeries(points), [points]);
  const largest = useMemo(
    () => [...(data?.accounts ?? [])].sort((a, b) => b.totals.total - a.totals.total),
    [data],
  );
  const selected = largest.find((a) => a.account === wanted) ?? largest[0] ?? null;
  const selectedName = selected?.account ?? '';
  const selectedRows = useMemo(() => accountSeries(points, selectedName), [points, selectedName]);

  if (isLoading) {
    return (
      <div className="space-y-4" aria-label="Loading reserves">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-lg border border-red-500/30 p-6 text-center space-y-3">
        <p className="text-sm text-foreground">Prices could not be read, so nothing can be valued right now.</p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          <ArrowsClockwise className="h-4 w-4 mr-1" /> Try again
        </Button>
      </div>
    );
  }

  const { totals, waxUsd } = data;
  const accounts = largest;
  const selectAccount = (name: string) => set('account', name, accounts[0]?.account ?? '');
  const exOwn = totalExcludingOwnTokens(data);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">🏛️ Protocol Reserves</h2>
          <p className="text-xs text-muted-foreground">
            {data.accounts.length} protocol accounts · read {new Date(data.at).toISOString().replace('T', ' ').slice(0, 16)} UTC
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <ArrowsClockwise className={`h-4 w-4 mr-1 ${isFetching ? 'animate-spin' : ''}`} />
          {isFetching ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {data.partial && (
        <div className="flex items-start gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3 text-xs text-yellow-400" role="status">
          <Warning className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Some readings failed, so the totals below are incomplete (too low). Open the accounts marked with a warning to see what is missing, or refresh.</span>
        </div>
      )}

      <ReservesOverview
        cards={{
          total: { value: totals.total },
          exOwn: { value: exOwn },
          pooled: { value: totals.pooled, note: `${data.positionCount} positions` },
          staked: { value: totals.staked, note: 'CPU / NET' },
          liquid: { value: totals.liquid },
          ram: { value: totals.ram, note: fmtBytes(data.ramBytes) },
        }}
        waxUsd={waxUsd}
        rows={combined}
        recordedDays={allPoints?.length ?? 0}
        rebuiltDays={(allPoints ?? []).filter((p) => p.rebuilt).length}
        missing={history.data?.missing ?? 0}
        loading={history.isLoading}
        failed={history.isError}
        metric={metric}
        onMetric={(m) => set('metric', m, 'total')}
        range={range}
        onRange={(r) => set('range', r, DEFAULT_RANGE)}
      />

      <div className="rounded-xl bg-card border border-border/50 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="py-2 pl-3 pr-2 text-left font-medium">Account</th>
              <th className="py-2 px-2 text-right font-medium hidden md:table-cell">Liquid</th>
              <th className="py-2 px-2 text-right font-medium hidden md:table-cell">Staked</th>
              <th className="py-2 px-2 text-right font-medium hidden md:table-cell">Pooled</th>
              <th className="py-2 px-2 text-right font-medium hidden md:table-cell">RAM</th>
              <th className="py-2 px-2 text-right font-medium">Total</th>
              <th className="py-2 pl-2 pr-3 text-right font-medium">Share</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <ReserveAccountRow
                key={a.account} account={a} grandTotal={totals.total} waxUsd={waxUsd}
                selected={a.account === selectedName} onSelect={selectAccount}
              />
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <ReserveAccountDetail
          account={selected} accounts={accounts} onSelect={selectAccount}
          grandTotal={totals.total} waxUsd={waxUsd} rows={selectedRows} historyLoading={history.isLoading}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <ShareBars
          title="By type"
          total={totals.total}
          items={[
            { key: 'liquid', label: 'Liquid tokens', wax: totals.liquid },
            { key: 'pooled', label: 'Pooled liquidity', wax: totals.pooled },
            { key: 'staked', label: 'Staked WAX', wax: totals.staked },
            { key: 'ram', label: 'RAM', wax: totals.ram },
          ].sort((a, b) => b.wax - a.wax)}
        />
        <ShareBars
          title="By asset"
          total={totals.total}
          items={data.byAsset.slice(0, 8).map((a) => ({
            key: a.key, label: a.label, wax: a.wax,
            note: a.key === 'eosio:RAM' ? fmtBytes(a.qty) : fmtQty(a.qty),
          }))}
        />
        <ShareBars
          title="By account"
          total={totals.total}
          items={accounts.slice(0, 8).map((a) => ({ key: a.account, label: a.account, wax: a.totals.total }))}
        />
      </div>

      <div className="rounded-lg border border-border/50 p-3 text-xs text-muted-foreground">
        <span className="text-foreground font-medium">Nulled CHEESE (eosio.null): </span>
        {data.nulled.cheese == null
          ? 'could not be read'
          : `${fmtQty(data.nulled.cheese)} CHEESE, worth ${fmtWax(data.nulled.wax)} (${fmtUsd(data.nulled.wax, waxUsd)}) at today's price`}
        . Permanently out of circulation and not part of the reserves above.
      </div>

      <ul className="text-[11px] text-muted-foreground space-y-1 list-disc pl-4">
        <li>Values use Alcor's trusted spot prices; USD goes through the WAX/USDC pool. Tokens without a trusted price are listed inside each account but not counted.</li>
        <li>Counted balances are read from the chain itself, not from an indexer.</li>
        <li>The public history files hold amounts and prices only; the totals are worked out here.</li>
        <li>Spot prices are not sale prices: selling large amounts, especially of CHEESE or HOLE, would fetch less.</li>
        <li>Pooled amounts are sized at each pool's current price and leave out uncollected fees.</li>
        <li>RAM is valued at the current market price for the whole amount owned, including RAM in use, before the 0.5% sale fee.</li>
        <li>Staked WAX is what each account staked itself, including WAX staked to other accounts and WAX being unstaked. Unclaimed voting rewards are not included.</li>
      </ul>
    </div>
  );
}
