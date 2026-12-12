import { useState } from 'react';
import { CaretDown, CaretRight, Warning } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import type { AccountReserves, ReservePart } from '@/lib/protocolReserves';
import { fmtBytes, fmtPct, fmtQty, fmtUsd, fmtWax } from './format';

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

interface Props { account: AccountReserves; grandTotal: number; waxUsd: number | null }

/** One protocol account: a summary row that opens to show what it holds. */
export function ReserveAccountRow({ account, grandTotal, waxUsd }: Props) {
  const [open, setOpen] = useState(false);
  const t = account.totals;
  const incomplete = account.failed.length > 0;
  const priced = account.liquid.filter((l) => l.wax != null);
  const unpriced = account.liquid.filter((l) => l.wax == null);

  return (
    <>
      <tr
        className="border-t border-border/50 cursor-pointer hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
        data-testid={`reserve-row-${account.account}`}
      >
        <td className="py-2 pl-3 pr-2">
          <button
            type="button"
            className="flex items-center gap-1.5 font-medium text-foreground"
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} details for ${account.account}`}
            onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          >
            {open ? <CaretDown className="h-3.5 w-3.5" /> : <CaretRight className="h-3.5 w-3.5" />}
            {account.account}
            {incomplete && <Warning className="h-3.5 w-3.5 text-yellow-400" aria-label="Incomplete" />}
          </button>
        </td>
        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{fmtWax(t.liquid)}</td>
        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{fmtWax(t.staked)}</td>
        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{fmtWax(t.pooled)}</td>
        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{fmtWax(t.ram)}</td>
        <td className="py-2 px-2 text-right tabular-nums font-semibold text-foreground">
          {fmtWax(t.total)}
          <span className="block text-[11px] font-normal text-muted-foreground">{fmtUsd(t.total, waxUsd)}</span>
        </td>
        <td className="py-2 pl-2 pr-3 text-right tabular-nums text-muted-foreground">{fmtPct(t.total, grandTotal)}</td>
      </tr>
      {open && (
        <tr className="bg-muted/20">
          <td colSpan={7} className="px-3 py-3">
            <div className="grid gap-4 md:grid-cols-3 text-xs">
              {incomplete && (
                <p className="md:col-span-3 text-yellow-400">
                  Could not read: {account.failed.map((f) => PART_LABEL[f]).join(', ')}. Those amounts are missing from this
                  account's total.
                </p>
              )}
              {account.staleTokens && (
                <p className="md:col-span-3 text-yellow-400">
                  The token list for this account is more than an hour old; WAX and CHEESE are still live.
                </p>
              )}

              <div className="space-y-1.5">
                <h4 className="font-semibold text-foreground">Liquid tokens</h4>
                {priced.length === 0 && <p className="text-muted-foreground">None with a trusted price.</p>}
                {priced.map((l) => (
                  <div key={l.key} className="flex justify-between gap-2">
                    <span className="text-foreground">{fmtQty(l.qty)} {l.symbol}</span>
                    <span className="text-muted-foreground tabular-nums">{fmtWax(l.wax)}</span>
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
                    <div className="flex justify-between gap-2"><span>CPU</span><span className="tabular-nums text-muted-foreground">{fmtWax(account.stake.cpu)}</span></div>
                    <div className="flex justify-between gap-2"><span>NET</span><span className="tabular-nums text-muted-foreground">{fmtWax(account.stake.net)}</span></div>
                    {account.stake.toOthers > 0 && (
                      <div className="flex justify-between gap-2"><span>of which staked to other accounts</span><span className="tabular-nums text-muted-foreground">{fmtWax(account.stake.toOthers)}</span></div>
                    )}
                    {account.stake.unstaking > 0 && (
                      <div className="flex justify-between gap-2"><span>Unstaking</span><span className="tabular-nums text-muted-foreground">{fmtWax(account.stake.unstaking)}</span></div>
                    )}
                  </>
                ) : <p className="text-muted-foreground">Unknown.</p>}
                {account.ram && (
                  <div className="flex justify-between gap-2 pt-1">
                    <span>RAM {fmtBytes(account.ram.quota)}{account.ram.usage != null && ` (${fmtBytes(account.ram.usage)} in use)`}</span>
                    <span className="tabular-nums text-muted-foreground">{fmtWax(account.ram.wax)}</span>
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
                      <span className="tabular-nums text-muted-foreground">{fmtWax(p.wax)}</span>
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
          </td>
        </tr>
      )}
    </>
  );
}
