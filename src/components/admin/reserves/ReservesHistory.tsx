import { useSearchParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Skeleton } from '@/components/ui/skeleton';
import { useReservesHistory } from '@/hooks/useReservesHistory';
import { PROTOCOL_ACCOUNTS, type ReservesHistoryPoint } from '@/lib/protocolReserves';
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
  const rows = points.map((p: ReservesHistoryPoint) => ({ ...p, account: account ? p.accounts[account] ?? null : null }));
  const lines = account ? [{ key: 'account', label: account, color: '#FACC15' }] : SERIES;
  const first = rows[0], last = rows[rows.length - 1];
  const headline = (p: (typeof rows)[number] | undefined) => (p ? (account ? p.account ?? 0 : p.total) : 0);

  return (
    <div className="rounded-lg border border-border/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">📈 History</h3>
          <p className="text-xs text-muted-foreground">
            {isLoading ? 'Loading recorded days…'
              : all.length === 0 ? 'One snapshot is recorded per day.'
              : `${all.length} day${all.length === 1 ? '' : 's'} recorded · ${changeText(headline(first), headline(last))} over the range shown`}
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
                <Tooltip
                  contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', fontSize: 12 }}
                  formatter={(value: number, name: string, item: { payload?: ReservesHistoryPoint }) =>
                    [`${fmtWax(value)} (${fmtUsd(value, item.payload?.waxUsd ?? null)})`, name]}
                />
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
            {(data?.missing ?? 0) > 0 && <span className="text-yellow-400">{data!.missing} recorded day(s) could not be read.</span>}
          </div>
        </>
      )}
    </div>
  );
}
