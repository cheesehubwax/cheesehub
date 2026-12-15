// Admin Reserves tab: selectable headline figures over one large history chart (CHEESEAnal layout).
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Skeleton } from '@/components/ui/skeleton';
import { METRICS, RANGES, ends, liquidityStart, previousKnown, type MetricKey, type RangeKey } from './series';
import { fmtAmount, rowSecondary, type CurrencyRow, type Money } from './currency';
import { axisDate, axisNumber, byteChange, changeText, fmtBytes, fmtWax, fullDate } from './format';

export interface OverviewCard { value: number; note?: string }

interface Props {
  /** Live figures for the cards. */
  cards: Record<MetricKey, OverviewCard>;
  /** Formats the live figures in the chosen currency. */
  money: Money;
  /** Combined history, trimmed to the selected range and in the chosen currency. */
  rows: CurrencyRow[];
  recordedDays: number;
  rebuiltDays: number;
  missing: number;
  loading: boolean;
  failed: boolean;
  metric: MetricKey;
  onMetric: (metric: MetricKey) => void;
  range: RangeKey;
  onRange: (range: RangeKey) => void;
}

export function ReservesOverview(props: Props) {
  const { cards, money, rows, recordedDays, rebuiltDays, missing, loading, failed, metric, onMetric, range, onRange } = props;
  const active = METRICS.find((m) => m.key === metric) ?? METRICS[0];
  const { first, last, previous } = ends(rows, active.key);
  const isRam = active.key === 'ram';
  const dayChange = isRam ? byteChange(previous, last) : changeText(previous, last, 2);
  const rebuiltRows = rows.filter((r) => r.rebuilt);
  const gapDays = rows.filter((r) => r.gaps).length;
  const noLpDays = rows.filter((r) => r.noLp).length;
  const noRateDays = rows.filter((r) => r.noRate).length;
  const lpStart = liquidityStart(rows);
  const includesLiquidity = metric === 'total' || metric === 'exOwn' || metric === 'pooled';
  const longSpan = rows.length > 366;

  return (
    <div className="w-full rounded-xl bg-card border border-border/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-foreground">📊 Overview · {active.label}</h3>
          <p className="text-xs text-muted-foreground">
            {loading ? 'Loading recorded days…'
              : recordedDays === 0 ? 'One snapshot is recorded per day.'
              : `${recordedDays} day${recordedDays === 1 ? '' : 's'} recorded${rebuiltDays ? ` (${rebuiltDays} rebuilt)` : ''} · ${changeText(first, last)} over the range shown`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {dayChange !== '—' && (
            <span className={`text-xs font-mono ${dayChange.startsWith('-') ? 'text-red-400' : 'text-green-400'}`}>
              {dayChange} vs previous day
            </span>
          )}
          <div className="flex rounded-md border border-border overflow-hidden" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                aria-pressed={r.key === range}
                onClick={() => onRange(r.key)}
                className={`px-2.5 h-8 text-xs ${r.key === range ? 'bg-cheese text-black font-semibold' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2" role="group" aria-label="Figure shown on the chart">
        {METRICS.map((m) => {
          const selected = m.key === active.key;
          const card = cards[m.key];
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => onMetric(m.key)}
              aria-pressed={selected}
              className="rounded-lg border border-border/50 px-2 py-2 text-center transition-colors hover:border-border"
              style={selected ? { backgroundColor: `${m.color}33`, borderColor: `${m.color}99`, boxShadow: `0 0 0 1px ${m.color}66` } : undefined}
            >
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{m.label}</div>
              <div className="text-sm font-mono font-semibold text-foreground leading-tight">{money.primary(card.value)}</div>
              <div className="text-[11px] font-mono text-muted-foreground">
                <span>{money.secondary(card.value)}</span>
                {card.note && <span> · {card.note}</span>}
              </div>
            </button>
          );
        })}
      </div>

      {loading ? (
        <Skeleton className="h-96 w-full" />
      ) : failed ? (
        <p className="text-xs text-yellow-400">The recorded history could not be loaded right now.</p>
      ) : recordedDays === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          No history has been recorded yet. Recording starts once the daily job has run on GitHub; each day adds one point here.
        </p>
      ) : (
        <>
          <div className="h-96">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="reservesOverviewGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={active.color} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={active.color} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.3} vertical={false} />
                <XAxis dataKey="date" tickFormatter={(d: string) => axisDate(d, longSpan)} minTickGap={24} tick={{ fontSize: 10, fill: 'hsl(var(--foreground))' }} stroke="hsl(var(--border))" />
                <YAxis domain={['auto', 'auto']} tickFormatter={isRam ? fmtBytes : axisNumber} width={76} tick={{ fontSize: 10, fill: 'hsl(var(--foreground))' }} stroke="hsl(var(--border))" />
                <Tooltip
                  content={({ active: shown, payload }) => {
                    if (!shown || !payload?.length) return null;
                    const row = payload[0].payload as CurrencyRow;
                    const value = row[active.key];
                    const prior = previousKnown(rows, row.date, active.key);
                    const since = isRam ? byteChange(prior, value) : changeText(prior, value, 2);
                    return (
                      <div className="bg-background/95 border border-border px-2 py-1 rounded text-xs font-mono max-w-[280px] space-y-0.5">
                        <div className="text-cheese">{isRam ? fmtBytes(value) : fmtAmount(value, money.code)}</div>
                        {isRam ? <div className="text-foreground/90">RAM value: {fmtWax(row.ramWax)}{money.code !== 'WAX' && row.rate != null && row.ramWax != null ? ` · ${fmtAmount(row.ramWax * row.rate, money.code)}` : ''}</div>
                          : value != null && <div className="text-foreground/90">{rowSecondary(money.code, row, value)}</div>}
                        {!isRam && row.noRate && <div className="text-muted-foreground">No saved {money.code} price for this day</div>}
                        {since !== '—' && <div className="text-foreground/90">{since} since previous day</div>}
                        {row.rebuilt && <div className="text-muted-foreground">Rebuilt from chain history</div>}
                        {includesLiquidity && row.noLp && <div className="text-muted-foreground">Liquidity positions were not recorded yet and are left out</div>}
                        {row.gaps && <div className="text-yellow-400 break-words">Not established, left off the line: {row.gaps}</div>}
                        <div className="text-muted-foreground">{fullDate(row.date)}</div>
                      </div>
                    );
                  }}
                />
                {rebuiltRows.length > 0 && (
                  <ReferenceArea
                    x1={rebuiltRows[0].date} x2={rebuiltRows[rebuiltRows.length - 1].date}
                    fill="hsl(var(--muted-foreground))" fillOpacity={0.08} strokeOpacity={0} ifOverflow="extendDomain"
                  />
                )}
                {includesLiquidity && lpStart && (
                  <ReferenceLine
                    x={lpStart} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4"
                    label={{ value: 'Liquidity recorded from here', position: 'insideTopRight', fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                  />
                )}
                <Area
                  type="monotone" dataKey={active.key} name={active.label} stroke={active.color} strokeWidth={2}
                  fill="url(#reservesOverviewGradient)" dot={rows.length <= 120 ? { r: 3, fill: active.color, strokeWidth: 0 } : false} activeDot={{ r: 4 }}
                  connectNulls isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>{isRam ? 'RAM quantity in bytes / KB / MB; valuation uses each day’s RAM price.' : `Values in ${money.code}, at each day's prices.`}</span>
            {!isRam && noRateDays > 0 && (
              <span data-testid="reserves-no-rate-note">
                {noRateDays} day{noRateDays === 1 ? '' : 's'} in this range {noRateDays === 1 ? 'has' : 'have'} no saved {money.code} price and {noRateDays === 1 ? 'is' : 'are'} left off the line.
              </span>
            )}
            {rebuiltRows.length > 0 && (
              <span data-testid="reserves-rebuilt-note">
                Shaded days were rebuilt from chain history and CHEESEAnal's liquidity snapshots. They leave out liquidity in pools
                CHEESEAnal does not track, so they read slightly lower than days recorded live.
              </span>
            )}
            {includesLiquidity && noLpDays > 0 && (
              <span data-testid="reserves-no-liquidity-note">
                Liquidity positions were not recorded {lpStart ? `before ${fullDate(lpStart)}` : 'on the days shown'}. Those days
                count liquid tokens, staked WAX and RAM only{lpStart ? ', so the totals step up on that date' : ''}. Tokens
                are valued at Alcor's market price of each day; a token with no trusted market then is not valued.
              </span>
            )}
            {gapDays > 0 && (
              <span className="text-yellow-400">
                {gapDays} day{gapDays === 1 ? '' : 's'} in this range {gapDays === 1 ? 'has' : 'have'} a part that could not be established and {gapDays === 1 ? 'is' : 'are'} left off the line.
              </span>
            )}
            {missing > 0 && <span className="text-yellow-400">{missing} recorded day(s) could not be read.</span>}
          </div>
        </>
      )}
    </div>
  );
}
