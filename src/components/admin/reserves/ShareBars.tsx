import type { Money } from './currency';
import { fmtPct } from './format';

export interface ShareBarItem { key: string; label: string; wax: number; note?: string }

/** Horizontal bars showing how a total splits up. */
export function ShareBars({ title, items, total, money }: { title: string; items: ShareBarItem[]; total: number; money: Money }) {
  return (
    <div className="rounded-lg border border-border/50 p-4 space-y-3">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing to show.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.key} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-foreground truncate">
                  {item.label}
                  {item.note && <span className="text-muted-foreground"> · {item.note}</span>}
                </span>
                <span className="text-muted-foreground whitespace-nowrap tabular-nums">
                  {money.primary(item.wax)} · {fmtPct(item.wax, total)}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-cheese"
                  style={{ width: `${total > 0 ? Math.min(100, Math.max(0, (item.wax / total) * 100)) : 0}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
