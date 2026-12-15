// Display helpers for the admin Reserves tab. Unknown values print as "—".

export function fmtWax(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const digits = Math.abs(value) >= 100 ? 0 : 2;
  return `${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} WAX`;
}

export function fmtUsd(wax: number | null | undefined, waxUsd: number | null): string {
  if (wax == null || waxUsd == null || !Number.isFinite(wax)) return '—';
  return `$${(wax * waxUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtQty(qty: number): string {
  const max = Math.abs(qty) >= 1000 ? 2 : Math.abs(qty) >= 1 ? 4 : 8;
  return qty.toLocaleString('en-US', { maximumFractionDigits: max });
}

export function fmtBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (Math.abs(bytes) >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (Math.abs(bytes) >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} bytes`;
}

export function fmtPct(part: number, whole: number): string {
  if (!(whole > 0)) return '—';
  const pct = (part / whole) * 100;
  return pct > 0 && pct < 0.1 ? '<0.1%' : `${pct.toFixed(1)}%`;
}

export function compact(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
}

/** Axis tick that stays readable for figures far below 1 (an account's value in BTC). */
export function axisNumber(value: number): string {
  const size = Math.abs(value);
  if (!Number.isFinite(value) || size === 0) return '0';
  if (size >= 1) return compact(value);
  const digits = Math.min(10, Math.ceil(-Math.log10(size)) + 2);
  return String(Number(value.toFixed(digits)));
}

/** Signed percentage change, or "—" when there is no basis. */
export function changeText(from: number | null | undefined, to: number | null | undefined, digits = 1): string {
  if (from == null || to == null || !(from > 0) || !Number.isFinite(to)) return '—';
  const pct = ((to - from) / from) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(digits)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayParts = (date: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? { year: m[1], month, day: String(Number(m[3])) } : null;
};

/** A day with its year, e.g. "12 Sep 2026": the history spans more than one year. Same text in every browser. */
export function fullDate(date: string): string {
  const p = dayParts(date);
  return p ? `${p.day} ${p.month} ${p.year}` : date;
}

/** Axis label: "12 Sep", or "Sep 26" when the chart spans more than a year. */
export function axisDate(date: string, long: boolean): string {
  const p = dayParts(date);
  if (!p) return date;
  return long ? `${p.month} ${p.year.slice(2)}` : `${p.day} ${p.month}`;
}

/** Signed quantity change, unaffected by currency or RAM market prices. */
export function byteChange(from: number | null, to: number | null): string {
  if (from == null || to == null) return '—';
  const delta = to - from;
  return `${delta >= 0 ? '+' : ''}${fmtBytes(delta)}`;
}
