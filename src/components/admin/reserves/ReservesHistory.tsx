import { useSearchParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Skeleton } from '@/components/ui/skeleton';
import { useReservesHistory } from '@/hooks/useReservesHistory';
import { PROTOCOL_ACCOUNTS, type ReservePart, type ReservesHistoryPoint } from '@/lib/protocolReserves';
import { fmtUsd, fmtWax } from './format';

const RANGES = [
  { key: '7d', label: '7D', days: 7 },
  { key: '30d', label: '30D', days: 30 },
  { key: '90d', label: '90D', days: 90 },
  { key: 'all', label: 'ALL', days: null },
] as const;

const SERIES = [
  { key: 'total', label: 'Total reserves', color: '#FACC15' },
  { key: 'exOwn', label: 'Without CHEESE and HOLE', color: '#3B82F6' },
  { key: 'pooled', label: 'Pooled liquidity', color: '#22C55E' },
  { key: 'staked', label: 'Staked WAX', color: '#EC4899' },
] as const;

const compact = (v: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
const shortDate = (d: string) => d.slice(5);

/** Change between the first and last point of a series, as text. */
function changeText(first: number, last: number): string {
  if (!(first > 0)) return '—';
  const pct = ((last - first) / first) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

const PART_LABEL: Record<ReservePart, string> = {
  account: 'stake, RAM and WAX', cheese: 'CHEESE balance', tokens: 'token balances',
  alcor: 'Alcor positions', taco: 'Taco pools', defibox: 'Defibox pools',
};

/** The parts that could not be established on a day, as text; empty when none. */
export function gapText(gaps: Record<string, ReservePart[]> | undefined, account: string): string {
  return Object.entries(gaps ?? {})
    .filter(([name]) => !account || name === account)
    .map(([name, parts]) => `${name} (${parts.map((p) => PART_LABEL[p] ?? p).join(', ')})`)
    .join('; ');
}

type Row = ReservesHistoryPoint & { account: number | null; shownGaps: string };

function DayTooltip({ active, payload, label }: { active?: boolean; label?: string; payload?: { name: string; value: number | null; color: string; payload: Row }[] }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs space-y-1 max-w-xs">
      <p className="font-semibold text-foreground">{label}</p>
      {payload.map((item) => (
        <p key={item.name} style={{ color: item.color }}>
          {item.name}: {item.value == null ? '—' : `${fmtWax(item.value)} (${fmtUsd(item.value, row.waxUsd ?? null)})`}
        </p>
      ))}
      {row.rebuilt && <p className="text-muted-foreground">Rebuilt from chain history, not recorded live.</p>}
      {row.shownGaps && <p className="text-yellow-400">Not established that day, so left off the line: {row.shownGaps}</p>}
    </div>
  );
}

/** Recorded daily history: combined, or one account at a time. */
export function ReservesHistory() {
  const [params, setParams] = useSearchParams();
  const { data, isLoading, isError } = useReservesHistory(true);

  const range = RANGES.find((r) => r.key === params.get('range')) ?? RANGES[1];
  const account = (PROTOCOL_ACCOUNTS as readonly string[]).includes(params.get('account') ?? '') ? params.get('account')! : '';
  const set = (key: string, value: string, fallback: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (value === fallback) next.delete(key); else next.set(key, value);
    return next;
  }, { replace: true });

  const all = data?.points ?? [];
  const points = range.days ? all.slice(-range.days) : all;
  // A day with a part that could not be established is left off the line it would understate.
  const rows: Row[] = points.map((p: ReservesHistoryPoint) => {
    const shownGaps = gapText(p.gaps, account);
    const whole = Object.keys(p.gaps ?? {}).length > 0;
    return {
      ...p,
      total: whole ? null : p.total, exOwn: whole ? null : p.exOwn, pooled: whole ? null : p.pooled, staked: whole ? null : p.staked,
      account: account && !shownGaps ? p.accounts[account] ?? null : null,
      shownGaps,
    } as unknown as Row;
  });
  const rebuiltRows = rows.filter((r) => r.rebuilt);
  const rebuiltAll = all.filter((p) => p.rebuilt).length;
  const gapDays = rows.filter((r) => r.shownGaps).length;
  const lines = account ? [{ key: 'account', label: account, color: '#FACC15' }] : SERIES;
  const usable = rows.filter((r) => (account ? r.account : (r.total as number | null)) != null);
  const first = usable[0], last = usable[usable.length - 1];
  const headline = (p: Row | undefined) => (p ? (account ? p.account ?? 0 : p.total) : 0);

  return (
    <div className="rounded-lg border border-border/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">📈 History</h3>
          <p className="text-xs text-muted-foreground">
            {isLoading ? 'Loading recorded days…'
              : all.length === 0 ? 'One snapshot is recorded per day.'
              : `${all.length} day${all.length === 1 ? '' : 's'} recorded${rebuiltAll ? ` (${rebuiltAll} rebuilt)` : ''} · ${changeText(headline(first), headline(last))} over the range shown`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="reserves-history-account">Account</label>
          <select
            id="reserves-history-account"
            className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            value={account}
            onChange={(e) => set('account', e.target.value, '')}
          >
            <option value="">All accounts</option>
            {PROTOCOL_ACCOUNTS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <div className="flex rounded-md border border-border overflow-hidden" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                aria-pressed={r.key === range.key}
                onClick={() => set('range', r.key, '30d')}
                className={`px-2.5 h-8 text-xs ${r.key === range.key ? 'bg-cheese text-black font-semibold' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-56 w-full" />
      ) : isError ? (
        <p className="text-xs text-yellow-400">The recorded history could not be loaded right now.</p>
      ) : all.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No history has been recorded yet. Recording starts once the daily job has run on GitHub; each day adds one point here.
        </p>
      ) : (
        <>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                <YAxis tickFormatter={compact} width={48} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} domain={['auto', 'auto']} />
                <Tooltip content={<DayTooltip />} />
                {rebuiltRows.length > 0 && (
                  <ReferenceArea
                    x1={rebuiltRows[0].date} x2={rebuiltRows[rebuiltRows.length - 1].date}
                    fill="hsl(var(--muted-foreground))" fillOpacity={0.08} strokeOpacity={0} ifOverflow="extendDomain"
                  />
                )}
                {lines.map((l) => (
                  <Line key={l.key} type="monotone" dataKey={l.key} name={l.label} stroke={l.color} strokeWidth={2} dot={{ r: 2 }} connectNulls isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            {lines.map((l) => (
              <span key={l.key} className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />
                {l.label}
              </span>
            ))}
            <span>Values in WAX, at each day's prices.</span>
            {rebuiltRows.length > 0 && (
              <span data-testid="reserves-rebuilt-note">
                Shaded days were rebuilt from chain history and CHEESEAnal's liquidity snapshots. They leave out liquidity in pools
                CHEESEAnal does not track, so they read slightly lower than days recorded live.
              </span>
            )}
            {gapDays > 0 && (
              <span className="text-yellow-400">
                {gapDays} day{gapDays === 1 ? '' : 's'} in this range {gapDays === 1 ? 'has' : 'have'} a part that could not be established and {gapDays === 1 ? 'is' : 'are'} left off the line.
              </span>
            )}
            {(data?.missing ?? 0) > 0 && <span className="text-yellow-400">{data!.missing} recorded day(s) could not be read.</span>}
          </div>
        </>
      )}
    </div>
  );
}
