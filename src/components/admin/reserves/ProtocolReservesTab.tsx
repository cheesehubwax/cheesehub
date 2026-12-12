import { ArrowsClockwise, Warning } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useProtocolReserves } from '@/hooks/useProtocolReserves';
import { totalExcludingOwnTokens } from '@/lib/protocolReserves';
import { ReserveAccountRow } from './ReserveAccountRow';
import { ReservesHistory } from './ReservesHistory';
import { ShareBars } from './ShareBars';
import { fmtBytes, fmtQty, fmtUsd, fmtWax } from './format';

function Kpi({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${strong ? 'border-cheese/40 bg-cheese/5' : 'border-border/50'}`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`font-bold tabular-nums ${strong ? 'text-xl text-cheese' : 'text-lg text-foreground'}`}>{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground tabular-nums">{sub}</p>}
    </div>
  );
}

/** Admin-only: what the protocol accounts hold right now, valued in WAX. */
export function ProtocolReservesTab({ autoRefresh }: { autoRefresh: boolean }) {
  const { data, isLoading, isError, isFetching, refetch } = useProtocolReserves(true, autoRefresh);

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
  const accounts = [...data.accounts].sort((a, b) => b.totals.total - a.totals.total);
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

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Kpi strong label="Total reserves" value={fmtWax(totals.total)} sub={fmtUsd(totals.total, waxUsd)} />
        <Kpi label="Without CHEESE and HOLE" value={fmtWax(exOwn)} sub={fmtUsd(exOwn, waxUsd)} />
        <Kpi label="Liquid tokens" value={fmtWax(totals.liquid)} sub={fmtUsd(totals.liquid, waxUsd)} />
        <Kpi label="Staked WAX (CPU / NET)" value={fmtWax(totals.staked)} sub={fmtUsd(totals.staked, waxUsd)} />
        <Kpi label={`Pooled liquidity (${data.positionCount} positions)`} value={fmtWax(totals.pooled)} sub={fmtUsd(totals.pooled, waxUsd)} />
        <Kpi label={`RAM owned (${fmtBytes(data.ramBytes)})`} value={fmtWax(totals.ram)} sub={fmtUsd(totals.ram, waxUsd)} />
      </div>

      <div className="rounded-lg border border-border/50 p-3 text-xs text-muted-foreground">
        <span className="text-foreground font-medium">Nulled CHEESE (eosio.null): </span>
        {data.nulled.cheese == null
          ? 'could not be read'
          : `${fmtQty(data.nulled.cheese)} CHEESE, worth ${fmtWax(data.nulled.wax)} (${fmtUsd(data.nulled.wax, waxUsd)}) at today's price`}
        . Permanently out of circulation and not part of the reserves above.
      </div>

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

      <ReservesHistory />

      <div className="rounded-lg border border-border/50 overflow-x-auto">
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
              <ReserveAccountRow key={a.account} account={a} grandTotal={totals.total} waxUsd={waxUsd} />
            ))}
          </tbody>
        </table>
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
