import { useId } from 'react';
import { cn } from '@/lib/utils';

/** The one "don't show this again" box used by every CHEESECrypt warning and tip. Presentational. */
export function CryptDontShowAgain({ checked, onChange, label = "Don't show this again", className }: {
  checked: boolean; onChange: (checked: boolean) => void; label?: string; className?: string;
}) {
  const id = useId();
  return <label htmlFor={id} className={cn('flex cursor-pointer items-center gap-2 text-xs text-muted-foreground', className)}>
    <input id={id} type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
    {label}
  </label>;
}
