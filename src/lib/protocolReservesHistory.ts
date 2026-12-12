// Reads the days recorded by scripts/protocol-history (amounts and prices only)
// and values them for the admin Reserves trend chart.
import { historyPoint, type ReservesHistoryIndex, type ReservesHistoryPoint } from '@/lib/protocolReserves';
import { mapLimit } from '@/lib/chainRequest';

const DEFAULT_OWNER = 'cheesehubwax';
const DEFAULT_REPO = 'cheesehub';
const DATA_BRANCH = 'protocol-history-data';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** GitHub Pages serves from <owner>.github.io, so the owner is derivable at runtime. */
function dataUrl(path: string): string {
  const override = import.meta.env.VITE_PROTOCOL_HISTORY_BASE as string | undefined;
  if (override) return `${override.replace(/\/$/, '')}/${path}`;
  let owner = DEFAULT_OWNER;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host.endsWith('.github.io')) owner = host.replace('.github.io', '');
  }
  return `https://raw.githubusercontent.com/${owner}/${DEFAULT_REPO}/${DATA_BRANCH}/data/${path}`;
}

async function fetchJson<T>(path: string, bust: boolean): Promise<T | null> {
  // Bucket the cache-buster per 10 minutes so the CDN copy is still reused.
  const suffix = bust ? `?t=${Math.floor(Date.now() / 600_000)}` : '';
  const res = await fetch(`${dataUrl(path)}${suffix}`, bust ? { cache: 'no-store' } : undefined);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Treasuries history unavailable (${res.status})`);
  return (await res.json()) as T;
}

/** Past days never change, so each is fetched once per page session. */
const settled = new Map<string, ReservesHistoryPoint>();

export interface ReservesHistory {
  points: ReservesHistoryPoint[];
  /** Days listed in the index that could not be read or were not usable. */
  missing: number;
}

/** Every recorded day, oldest first. Empty when nothing has been recorded yet. */
export async function fetchReservesHistory(): Promise<ReservesHistory> {
  const index = await fetchJson<ReservesHistoryIndex>('index.json', true);
  const days = [...new Set((index?.days ?? []).filter((d) => typeof d === 'string' && DAY.test(d)))].sort();
  const today = new Date().toISOString().slice(0, 10);
  let missing = 0;
  const points = await mapLimit(days, 12, async (date) => {
    const hit = settled.get(date);
    if (hit) return hit;
    try {
      const point = historyPoint(date, await fetchJson<unknown>(`days/${date}.json`, date === today));
      if (!point) { missing++; return null; }
      if (date !== today) settled.set(date, point);
      return point;
    } catch {
      missing++;
      return null;
    }
  });
  return { points: points.filter((p): p is ReservesHistoryPoint => p != null), missing };
}
