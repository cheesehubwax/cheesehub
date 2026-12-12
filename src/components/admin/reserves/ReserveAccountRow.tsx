import { Warning } from '@phosphor-icons/react';
import type { AccountReserves } from '@/lib/protocolReserves';
import type { Money } from './currency';
import { fmtPct } from './format';

interface Props {
  account: AccountReserves;
  grandTotal: number;
  money: Money;
  selected: boolean;
  onSelect: (account: string) => void;
}

/** One protocol account in the list; choosing it opens its details below the table. */
export function ReserveAccountRow({ account, grandTotal, money, selected, onSelect }: Props) {
  const t = account.totals;
  return (
    <tr
      className={`border-t border-border/50 cursor-pointer hover:bg-muted/30 ${selected ? 'bg-cheese/10' : ''}`}
      onClick={() => onSelect(account.account)}
      data-testid={`reserve-row-${account.account}`}
    >
      <td className="py-2 pl-3 pr-2">
        <button
          type="button"
          className={`flex items-center gap-1.5 font-medium ${selected ? 'text-cheese' : 'text-foreground'}`}
          aria-pressed={selected}
          aria-label={`Show details for ${account.account}`}
          onClick={(e) => { e.stopPropagation(); onSelect(account.account); }}
        >
          {account.account}
          {account.failed.length > 0 && <Warning className="h-3.5 w-3.5 text-yellow-400" aria-label="Incomplete" />}
        </button>
      </td>
      <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{money.primary(t.liquid)}</td>
      <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{money.primary(t.staked)}</td>
      <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{money.primary(t.pooled)}</td>
      <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{money.primary(t.ram)}</td>
      <td className="py-2 px-2 text-right tabular-nums font-semibold text-foreground">
        {money.primary(t.total)}
        <span className="block text-[11px] font-normal text-muted-foreground">{money.secondary(t.total)}</span>
      </td>
      <td className="py-2 pl-2 pr-3 text-right tabular-nums text-muted-foreground">{fmtPct(t.total, grandTotal)}</td>
    </tr>
  );
}
