import { cryptHistoryEndpoints, fetchCryptHistoryJson } from '@/lib/cryptNetworkPrivacy';
import { mergeMemos, roomStreamRows, streamRows, type ChainMemo, STREAM_FILTER } from '@/lib/cheeseCrypt';
import { rainChatters, type RainActivity } from '@/lib/cryptRain';

/** One account-blind router stream plus legacy account transfers in Standard only. No date/page cap.
 * Cursor overlap keeps timestamp ties together; a stalled/capped provider fails closed, never invents exhaustion. */
export async function findRainRecipients(opts: {
  account: string; maximum: boolean; spots: number; eligible: ReadonlySet<string>;
  seed: ChainMemo[]; decode: (rows: ChainMemo[]) => RainActivity[]; cancelled: () => boolean;
  fetchPage?: (query: string) => Promise<any[]>;
}): Promise<string[]> {
  const fetchPage = opts.fetchPage ?? (async (q: string) => {
    for (const host of await cryptHistoryEndpoints()) {
      try {
        const j = await fetchCryptHistoryJson(host, `/v2/history/get_actions?${q}`);
        if (!Array.isArray(j.actions)) throw new Error('Invalid history response');
        return j.actions;
      } catch { /* next permitted provider */ }
    }
    throw new Error('Could not read rain history. No payment was sent.');
  });
  let rows = opts.seed, before: number | null = null;
  const queries = [`account=crypt.cheese&${STREAM_FILTER}`, ...(!opts.maximum ? [`account=${opts.account}&filter=cheeseburger:transfer`] : [])];
  const done = new Set<string>();
  for (;;) {
    if (opts.cancelled()) throw new Error('Rain search cancelled.');
    const frontiers: number[] = [];
    for (const query of queries) {
      if (done.has(query)) continue;
      const page = await fetchPage(`${query}&sort=desc&limit=100${before == null ? '' : `&before=${encodeURIComponent(new Date(before).toISOString())}`}`);
      if (opts.cancelled()) throw new Error('Rain search cancelled.');
      const times = page.map(a => Date.parse(String(a['@timestamp'] ?? a.timestamp).replace(/Z$/, '') + 'Z'));
      if (times.some(t => !Number.isFinite(t))) throw new Error('Unreadable history timestamp. No payment was sent.');
      const oldest = Math.min(...times);
      if (page.length < 100) done.add(query); else frontiers.push(oldest);
      const legacy: ChainMemo[] = query.includes('filter=cheeseburger') ? page.flatMap((a,i) => {
        const d = a.act?.data;
        return d && a.act?.authorization?.some((x: any) => x.actor === d.from) && typeof a.trx_id === 'string'
          ? [{ txId: a.trx_id, time: times[i], from: d.from, to: d.to, memo: d.memo ?? '', quantity: d.quantity ?? '' }] : [];
      }) : [];
      rows = mergeMemos(rows, [...legacy, ...streamRows(opts.account, page), ...roomStreamRows(page)]);
    }
    const activity = opts.decode(rows);
    const found = rainChatters(activity, opts.account, opts.eligible, opts.spots);
    // A recipient older than an unfinished source's frontier is not yet known to be among the latest N.
    const frontier = Math.max(...frontiers);
    const last = found.length ? Math.max(...activity.filter(m => m.from === found[found.length - 1] && rainChatters([m], opts.account, opts.eligible, 1).length).map(m => m.time)) : -Infinity;
    if (done.size === queries.length || found.length === opts.spots && last > frontier) return found;
    const next = frontier + 1; // 1ms overlap for identical timestamps
    if (before != null && next >= before) throw new Error('History paging stalled. Rain was not sent; try another history server.');
    before = next;
  }
}
