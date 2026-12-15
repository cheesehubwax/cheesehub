// Admin Reserves tab: one account's history charts and holdings, shown below the accounts list.
import { AnalChartCard } from '@/components/anal/AnalChartCard';
import { Badge } from '@/components/ui/badge';
import type { AccountReserves, ReservePart } from '@/lib/protocolReserves';
import { ends, previousKnown, type MetricKey } from './series';
import { fmtAmount, rowSecondary, type CurrencyRow, type Money } from './currency';
import { axisNumber, byteChange, changeText, fmtBytes, fmtWax, fmtPct, fmtQty } from './format';

const PART_LABEL: Record<ReservePart, string> = {
  account: 'stake and RAM',
  cheese: 'CHEESE balance',
  tokens: 'other tokens',
  alcor: 'Alcor positions',
  taco: 'Taco pools',
  defibox: 'Defibox pools',
};

const RANGE_LABEL = { 'in-range': 'In range', 'below-range': 'Out of range', 'above-range': 'Out of range' } as const;
const VENUE_LABEL = { alcor: 'Alcor', taco: 'Taco', defibox: 'Defibox' } as const;

const CHARTS: { key: MetricKey; label: string; color: string; type: 'area' | 'line' }[] = [
  { key: 'total', label: 'Account value', color: '#FACC15', type: 'area' },
  { key: 'liquid', label: 'Liquid tokens', color: '#38BDF8', type: 'line' },
  { key: 'pooled', label: 'Pooled liquidity', color: '#22C55E', type: 'line' },
  { key: 'staked', label: 'Staked WAX', color: '#EC4899', type: 'line' },
  { key: 'ram', label: 'RAM owned', color: '#A855F7', type: 'line' },
];

interface Props {
  account: AccountReserves;
  /** Every account, largest first, for the switcher. */
  accounts: AccountReserves[];
  onSelect: (account: string) => void;
  grandTotal: number;
  money: Money;
  /** This account's history, trimmed to the selected range and in the chosen currency. */
  rows: CurrencyRow[];
  historyLoading: boolean;
}

export function ReserveAccountDetail({ account, accounts, onSelect, grandTotal, money, rows, historyLoading }: Props) {
  const t = account.totals;
  const incomplete = account.failed.length > 0;
  const priced = account.liquid.filter((l) => l.wax != null);
  const unpriced = account.liquid.filter((l) => l.wax == null);
  const hasHistory = rows.some((r) => r.total != null || r.ram != null);
  const total = ends(rows, 'total');
  const gapDays = rows.filter((r) => r.gaps).length;
  const noLpDays = rows.filter((r) => r.noLp && r.total != null).length;
  const noRateDays = rows.filter((r) => r.noRate).length;
  // A chart is worth showing only where the account holds, or has held, something of that kind.
  const charts = CHARTS.filter((c) => c.key === 'total' || (t[c.key as 'liquid'] ?? 0) > 0 || rows.some((r) => (r[c.key] ?? 0) > 0));
  const id = account.account.replace(/[^a-z0-9]/gi, '_');

  const extras = (key: MetricKey) => (date: string, value: number): string[] => {
    const row = rows.find((r) => r.date === date);
    const lines = key === 'ram'
      ? [`RAM value: ${fmtWax(row?.ramWax)}`, ...(money.code !== 'WAX' && row?.rate != null && row.ramWax != null ? [fmtAmount(row.ramWax * row.rate, money.code)] : [])]
      : [rowSecondary(money.code, row, value)].filter((line) => line !== '—');
    const prior = previousKnown(rows, date, key);
    const since = key === 'ram' ? byteChange(prior, value) : changeText(prior, value, 2);
    if (since !== '—') lines.push(`${since} since previous day`);
    if (row?.rebuilt) lines.push('rebuilt from chain history');
    if (row?.noLp && (key === 'total' || key === 'pooled')) lines.push('liquidity positions not recorded yet');
    return lines;
  };

  return (
    <div className="w-full rounded-xl bg-card border border-border/50 p-4 space-y-4" data-testid="reserve-detail">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span aria-hidden>🔍</span>
          <label className="sr-only" htmlFor="reserves-detail-account">Account</label>
          <select
            id="reserves-detail-account"
            className="h-8 rounded-md border border-border bg-background px-2 text-sm font-medium text-foreground"
            value={account.account}
            onChange={(e) => onSelect(e.target.value)}
          >
            {accounts.map((a) => <option key={a.account} value={a.account}>{a.account}</option>)}
          </select>
        </div>
        <div className="text-right">
          <p className="text-sm font-mono font-semibold text-foreground">
            {money.primary(t.total)} <span className="font-normal text-muted-foreground">· {money.secondary(t.total)}</span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            {fmtPct(t.total, grandTotal)} of treasuries{hasHistory ? ` · ${changeText(total.first, total.last)} over the range shown` : ''}
          </p>
        </div>
      </div>

      {incomplete && (
        <p className="text-xs text-yellow-400">
          Could not read: {account.failed.map((f) => PART_LABEL[f]).join(', ')}. Those amounts are missing from this account's total.
        </p>
      )}
      {account.staleTokens && (
        <p className="text-xs text-yellow-400">The token list for this account is more than an hour old; WAX and CHEESE are still live.</p>
      )}

      {hasHistory ? (
        <div className="grid gap-4 md:grid-cols-2">
          {charts.map((c) => (
            <AnalChartCard
              key={c.key}
              title={`${account.account} · ${c.label} (${c.key === 'ram' ? 'bytes' : money.code})`}
              label={c.label}
              value={c.key === 'ram' ? <>{fmtBytes(account.ram?.quota)}<span className="block text-[11px] font-normal text-muted-foreground">{fmtWax(account.ram?.wax)}{money.code !== 'WAX' ? ` · ${money.primary(account.ram?.wax)}` : ''}</span></> : money.primary(t[c.key as 'total'])}
              data={rows as unknown as Record<string, unknown>[]}
              dataKey={c.key}
              type={c.type}
              gradientId={`reserve_${id}_${c.key}`}
              color={c.color}
              format={(v) => c.key === 'ram' ? fmtBytes(v) : fmtAmount(v, money.code)}
              yFormat={c.key === 'ram' ? fmtBytes : axisNumber}
              valueClass="text-cheese"
              extras={extras(c.key)}
              connectNulls
            />
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {historyLoading ? 'Loading recorded days…' : 'No history is recorded for this account yet, so there are no charts to show.'}
        </p>
      )}
      {noLpDays > 0 && (
        <p className="text-[11px] text-muted-foreground" data-testid="reserve-detail-no-liquidity-note">
          Liquidity positions were not recorded on the earliest {noLpDays} day{noLpDays === 1 ? '' : 's'} shown. Those days leave pooled
          liquidity out of this account's value; its tokens are valued at Alcor's market price of each day.
        </p>
      )}
      {noRateDays > 0 && (
        <p className="text-[11px] text-muted-foreground">
          {noRateDays} day{noRateDays === 1 ? '' : 's'} shown {noRateDays === 1 ? 'has' : 'have'} no saved {money.code} price and {noRateDays === 1 ? 'is' : 'are'} left off the currency charts; RAM quantities remain visible.
        </p>
      )}
      {gapDays > 0 && (
        <p className="text-[11px] text-yellow-400">
          {gapDays} day{gapDays === 1 ? '' : 's'} in this range {gapDays === 1 ? 'has' : 'have'} a part of this account that could not be established and {gapDays === 1 ? 'is' : 'are'} left off its charts.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-3 text-xs border-t border-border/40 pt-4">
        <div className="space-y-1.5">
          <h4 className="font-semibold text-foreground">Liquid tokens</h4>
          {priced.length === 0 && <p className="text-muted-foreground">None with a trusted price.</p>}
          {priced.map((l) => (
            <div key={l.key} className="flex justify-between gap-2">
              <span className="text-foreground">{fmtQty(l.qty)} {l.symbol}</span>
              <span className="text-muted-foreground tabular-nums">{money.primary(l.wax)}</span>
            </div>
          ))}
          {unpriced.length > 0 && (
            <p className="text-muted-foreground pt-1">
              Not counted (no trusted price): {unpriced.map((l) => `${fmtQty(l.qty)} ${l.symbol}`).join(', ')}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <h4 className="font-semibold text-foreground">Staked WAX and RAM</h4>
          {account.stake ? (
            <>
              <div className="flex justify-between gap-2"><span>CPU</span><span className="tabular-nums text-muted-foreground">{money.primary(account.stake.cpu)}</span></div>
              <div className="flex justify-between gap-2"><span>NET</span><span className="tabular-nums text-muted-foreground">{money.primary(account.stake.net)}</span></div>
              {account.stake.toOthers > 0 && (
                <div className="flex justify-between gap-2"><span>of which staked to other accounts</span><span className="tabular-nums text-muted-foreground">{money.primary(account.stake.toOthers)}</span></div>
              )}
              {account.stake.unstaking > 0 && (
                <div className="flex justify-between gap-2"><span>Unstaking</span><span className="tabular-nums text-muted-foreground">{money.primary(account.stake.unstaking)}</span></div>
              )}
            </>
          ) : <p className="text-muted-foreground">Unknown.</p>}
          {account.ram && (
            <div className="flex justify-between gap-2 pt-1">
              <span>RAM {fmtBytes(account.ram.quota)}{account.ram.usage != null && ` (${fmtBytes(account.ram.usage)} in use)`}</span>
              <span className="tabular-nums text-muted-foreground">{money.primary(account.ram.wax)}</span>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <h4 className="font-semibold text-foreground">Liquidity positions ({account.positions.length})</h4>
          {account.positions.length === 0 && (
            <p className="text-muted-foreground">{account.failed.some((f) => f === 'alcor' || f === 'tokens') ? 'Unknown.' : 'None.'}</p>
          )}
          {account.positions.map((p, i) => (
            <div key={`${p.venue}-${p.poolId ?? p.pair}-${i}`} className="space-y-0.5 border-b border-border/30 pb-1.5 last:border-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-foreground">
                  {p.pair}
                  <span className="text-muted-foreground"> · {VENUE_LABEL[p.venue]}{p.feePct != null ? ` ${p.feePct}%` : ''}</span>
                </span>
                <span className="tabular-nums text-muted-foreground">{money.primary(p.wax)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>{fmtQty(p.a.qty)} {p.a.symbol} + {fmtQty(p.b.qty)} {p.b.symbol}</span>
                {p.range && (
                  <Badge className={p.range === 'in-range' ? 'bg-green-500/20 text-green-400' : 'bg-yellow-500/20 text-yellow-400'}>
                    {RANGE_LABEL[p.range]}
                  </Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
