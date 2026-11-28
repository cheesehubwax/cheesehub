import { describe, expect, it } from 'vitest';
import { validateRoomStream, ROOM_STREAM_CACHE_MAX } from '@/lib/cryptHistoryCache';

const row = (i: number, extra: Record<string, unknown> = {}) => ({ txId: `t${i}`, time: 1_700_000_000_000 + i, from: 'a', to: 'eosio.null', memo: `CRYPT2:x${i}`, quantity: '0.0000 CHEESE', ...extra });

describe('room stream cache', () => {
  it('keeps only CRYPT2 copies to eosio.null with whitelisted fields', () => {
    const rows = validateRoomStream({ version: 1, mode: 'standard', rows: [row(1, { plain: 'secret' }), row(2, { to: 'bob' }), row(3, { memo: 'CRYPT1:z' })] }, 'standard')!;
    expect(rows).toEqual([{ txId: 't1', time: row(1).time, from: 'a', to: 'eosio.null', memo: 'CRYPT2:x1', quantity: '0.0000 CHEESE' }]);
  });
  it('rejects another privacy mode and bounds size newest-first', () => {
    expect(validateRoomStream({ version: 1, mode: 'maximum', rows: [row(1)] }, 'standard')).toBeNull();
    const rows = validateRoomStream({ version: 1, mode: 'standard', rows: Array.from({ length: ROOM_STREAM_CACHE_MAX + 5 }, (_, i) => row(i)) }, 'standard')!;
    expect(rows).toHaveLength(ROOM_STREAM_CACHE_MAX);
    expect(rows[0].txId).toBe(`t${ROOM_STREAM_CACHE_MAX + 4}`);
  });
});
