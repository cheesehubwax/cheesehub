import { describe, expect, it } from 'vitest';
import { activeReactions, canChangeReaction, reactionOpen, encodeReaction, isReaction, parseReaction, reactionPills, reactionsToMe, targetRef } from '@/lib/cryptReactions';
import { pendingReactionTargets } from '@/hooks/useCryptReactionNavigation';

const row = (key: string, from: string, time: number, text: string) => ({ key, from, time, text, missing: 0 });
const r = (key: string, from: string, time: number, add: boolean, author: string, at: number, emoji: '👍' | '🧀' = '👍') =>
  row(key, from, time, encodeReaction({ add, author, time: at, emoji }));

describe('reactions', () => {
  it('round-trips thumbs down and aggregates it through the existing reaction controls', () => {
    const reaction = { add: true, author: 'alice', time: 100, emoji: '👎' as const, replace: true as const };
    const text = encodeReaction(reaction);
    expect(parseReaction(text)).toEqual(reaction);
    const active = activeReactions([row('down', 'bob', 200, text)], new Set(['alice:100']));
    expect(reactionPills(active, 'bob').get('alice:100')).toEqual([{ emoji: '👎', count: 1, mine: true, from: ['bob'] }]);
    const remove = encodeReaction({ ...reaction, add: false });
    expect(activeReactions([row('down', 'bob', 200, text), row('remove', 'bob', 201, remove)], new Set(['alice:100']))).toEqual([]);
  });
  it('measures the inclusive 24-hour change window from when the reaction was placed', () => {
    const time = 1000;
    expect(canChangeReaction(time, time + 24 * 60 * 60 * 1000)).toBe(true);
    expect(canChangeReaction(time, time + 24 * 60 * 60 * 1000 + 1)).toBe(false);
    expect(canChangeReaction(time, time - 1)).toBe(false);
    expect(canChangeReaction(NaN, time)).toBe(false);
  });
  it('allows a first reaction on a message of any age, then locks it 24 hours after placing', () => {
    const day = 86400000, msg = 100, placed = msg + 30 * day;
    const targets = new Set(['alice:100']);
    const added = activeReactions([r('1', 'bob', placed, true, 'alice', msg)], targets);
    expect(added.map(a => [a.from, a.emoji, a.placed])).toEqual([['bob', '👍', placed]]);
    expect(reactionOpen(added, 'bob', 'alice:100', placed + day)).toBe(true);
    expect(reactionOpen(added, 'bob', 'alice:100', placed + day + 1)).toBe(false);
    expect(reactionOpen(added, 'carol', 'alice:100', placed + 99 * day)).toBe(true);
    const set = (k: string, t: number, add: boolean, emoji: '😂' | '👍') => row(k, 'bob', t, encodeReaction({ add, author: 'alice', time: msg, emoji, replace: true }));
    // A replacement inside the window keeps the original placement time (no extending by re-picking).
    const replaced = activeReactions([r('1', 'bob', placed, true, 'alice', msg), set('2', placed + 1000, true, '😂')], targets);
    expect(replaced.map(a => [a.emoji, a.placed])).toEqual([['😂', placed]]);
    expect(activeReactions([r('1', 'bob', placed, true, 'alice', msg), set('2', placed + 1000, true, '😂'), set('3', placed + day + 1, false, '👍')], targets).map(a => a.emoji)).toEqual(['😂']);
    // After removing in time, adding again starts a fresh placement.
    const readd = activeReactions([r('1', 'bob', placed, true, 'alice', msg), set('2', placed + 5, false, '👍'), set('3', placed + 10 * day, true, '😂')], targets);
    expect(readd.map(a => [a.emoji, a.placed])).toEqual([['😂', placed + 10 * day]]);
  });
  it('atomically replaces all my legacy emojis without changing another person’s reaction', () => {
    const set = encodeReaction({ add: true, author: 'alice', time: 100, emoji: '😂', replace: true });
    expect(isReaction(set)).toBe(true);
    expect(parseReaction(set)).toEqual({ add: true, author: 'alice', time: 100, emoji: '😂', replace: true });
    const active = activeReactions([r('1', 'bob', 200, true, 'alice', 100), r('2', 'bob', 210, true, 'alice', 100, '🧀'),
      r('3', 'carol', 220, true, 'alice', 100), row('4', 'bob', 230, set)], new Set(['alice:100']));
    expect(active.map(a => [a.from, a.emoji])).toEqual([['carol', '👍'], ['bob', '😂']]);
  });
  it('removes only the sending account’s reactions in one control', () => {
    const remove = encodeReaction({ add: false, author: 'alice', time: 100, emoji: '👍', replace: true });
    const active = activeReactions([r('1', 'bob', 200, true, 'alice', 100), r('2', 'bob', 210, true, 'alice', 100, '🧀'),
      r('3', 'carol', 220, true, 'alice', 100), row('4', 'bob', 230, remove)], new Set(['alice:100']));
    expect(active.map(a => [a.from, a.emoji])).toEqual([['carol', '👍']]);
  });
  it('rejects late replacements and removals while retaining the placed reaction', () => {
    const end = 100 + 24 * 60 * 60 * 1000;
    const rows = [r('1', 'bob', 100, true, 'alice', 100),
      row('3', 'bob', end + 2, encodeReaction({ add: true, author: 'alice', time: 100, emoji: '😂', replace: true })),
      row('4', 'bob', end + 3, encodeReaction({ add: false, author: 'alice', time: 100, emoji: '👍', replace: true })),
      r('5', 'bob', end + 4, false, 'alice', 100)];
    expect(activeReactions(rows, new Set(['alice:100'])).map(a => [a.from, a.emoji])).toEqual([['bob', '👍']]);
    expect(activeReactions([r('1', 'carol', end + 1, true, 'alice', 100)], new Set(['alice:100'])).map(a => a.from)).toEqual(['carol']);
  });
  it('accepts removal at exactly 24 hours and ignores incomplete or premature controls', () => {
    const remove = encodeReaction({ add: false, author: 'alice', time: 100, emoji: '👍', replace: true });
    expect(activeReactions([r('1', 'bob', 200, true, 'alice', 100), row('2', 'bob', 200 + 86400000, remove)], new Set(['alice:100']))).toEqual([]);
    expect(activeReactions([r('1', 'bob', 99, true, 'alice', 100), { ...r('2', 'bob', 200, true, 'alice', 100), missing: 1 }], new Set(['alice:100']))).toEqual([]);
  });
  it('round-trips and rejects off-palette emoji', () => {
    const t = encodeReaction({ add: true, author: 'alice', time: 1234, emoji: '🧀' });
    expect(isReaction(t)).toBe(true);
    expect(parseReaction(t)).toEqual({ add: true, author: 'alice', time: 1234, emoji: '🧀' });
    expect(parseReaction('\u0006R1:+:alice:ya:🐸')).toBeNull();
    const poop = encodeReaction({ add: true, author: 'alice', time: 1234, emoji: '💩' });
    expect(parseReaction(poop)).toEqual({ add: true, author: 'alice', time: 1234, emoji: '💩' });
  });
  it('newest add/remove per reactor wins and counts aggregate', () => {
    const targets = new Set([targetRef('alice', 100)]);
    const rows = [r('1', 'bob', 200, true, 'alice', 100), r('2', 'carol', 210, true, 'alice', 100), r('3', 'bob', 220, false, 'alice', 100), r('4', 'dave', 230, true, 'zed', 5)];
    const active = activeReactions(rows, targets);
    expect(active.map(a => a.from)).toEqual(['carol']);
    expect(reactionPills(active, 'carol').get('alice:100')).toEqual([{ emoji: '👍', count: 1, mine: true, from: ['carol'] }]);
  });
  it('only others reacting to my messages alert me', () => {
    const active = activeReactions([r('1', 'alice', 200, true, 'alice', 100), r('2', 'bob', 210, true, 'alice', 100)], new Set(['alice:100']));
    expect(reactionsToMe(active, 'alice').map(a => a.key)).toEqual(['2']);
  });
  it('reaction alerts count per message and clear independently of replies', () => {
    const active = activeReactions([r('1', 'bob', 200, true, 'alice', 100), r('2', 'carol', 210, true, 'alice', 100, '🧀'), r('3', 'bob', 220, true, 'alice', 150)], new Set(['alice:100', 'alice:150']));
    const rows = new Map([['alice:100', { key: 'm1', time: 100 }], ['alice:150', { key: 'm2', time: 150 }]]);
    const pending = pendingReactionTargets(active, 'alice', rows, undefined, 0);
    expect(pending.map(p => p.key)).toEqual(['m1', 'm2']);
    // Seeing a reply (a separate store) has no effect; seeing m1's reactions leaves m2 pending.
    expect(pendingReactionTargets(active, 'alice', rows, { pending: [], seen: ['1', '2'] }, 0).map(p => p.key)).toEqual(['m2']);
  });
});
