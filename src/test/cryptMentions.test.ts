import { describe, expect, it } from 'vitest';
import { alertsAccount, mentionsAccount, parseMentions } from '@/lib/cryptMentions';
import { encodeReply } from '@/lib/cryptReply';
import { unreadReplies } from '@/lib/cryptUnread';
import { saveReplyViews } from '@/lib/cryptReplyViews';

describe('WAX account mentions', () => {
  it('recognizes eventhorizon and dotted qu.ug.wam with sentence punctuation', () => {
    const text = 'Hello @eventhorizon, please ask @qu.ug.wam.';
    expect(parseMentions(text).map(m => m.account)).toEqual(['eventhorizon', 'qu.ug.wam']);
    expect(parseMentions(text).map(m => text.slice(m.start, m.end))).toEqual(['@eventhorizon', '@qu.ug.wam']);
  });
  it('matches exact accounts, never prefixes', () => {
    expect(mentionsAccount('@qu.ug.wam @eventhorizon', 'qu.ug')).toBe(false);
    expect(mentionsAccount('@eventhorizon', 'eventhorizon')).toBe(true);
  });
  it('rejects invalid, overlong, uppercase, email and URL handles', () => {
    expect(parseMentions('a@eventhorizon @@eventhorizon @eventhorizonx @qu.ug.wam6 @ALICE @alice_name @alice-name https://example.com/?to=@alice www.example.com/@alice')).toEqual([]);
  });
  it('accepts mentions beside punctuation, emoji and newlines', () => {
    expect(parseMentions('(@alice)! 🧀@bob\nhttps://example.com/\n@qu.ug.wam?').map(m => m.account)).toEqual(['alice', 'bob', 'qu.ug.wam']);
  });
  it('does not summon accounts from quoted snippets or embedded YouTube titles', () => {
    expect(mentionsAccount(encodeReply({ author: 'bob', time: 1, quote: '@alice' }, 'hello'), 'alice')).toBe(false);
    expect(mentionsAccount('https://youtu.be/dQw4w9WgXcQ 〔@alice〕', 'alice')).toBe(false);
    expect(mentionsAccount(encodeReply({ author: 'bob', time: 1, quote: 'hello' }, '@alice [nft:123]'), 'alice')).toBe(true);
  });
  it('unifies a quote-reply and repeated mentions into one alert', () => {
    const text = encodeReply({ author: 'alice', time: 1, quote: 'q' }, '@alice @alice');
    expect(alertsAccount(text, 'alice')).toBe(true);
    expect(unreadReplies([{ from: 'bob', to: 'alice', time: 10, group: { id: 'room' }, text }], 'alice', { 'group:room': 5 })).toEqual({ 'group:room': 1 });
  });
  it('counts complete new incoming public-group mentions, never own, unreadable or old messages', () => {
    const row = { from: 'bob', to: 'alice', time: 10, group: null, igroup: 'publicroom', text: '@alice', missing: 0 };
    expect(unreadReplies([row, { ...row, from: 'alice' }, { ...row, missing: 1 }, { ...row, text: null }, { ...row, time: 2 }], 'alice', { 'group:publicroom': 5 })).toEqual({ 'group:publicroom': 1 });
  });
  it('sidebar receipts preserve skipped mentions and exclude already viewed mentions after a jump', () => {
    saveReplyViews('eventhorizon', { 'group:room': { pending: ['skipped'], seen: ['viewed'] } });
    const row = { from: 'bob', to: 'eventhorizon', time: 10, group: { id: 'room' }, text: '@eventhorizon' };
    expect(unreadReplies([{ ...row, key: 'skipped' }, { ...row, key: 'viewed', time: 30 }], 'eventhorizon', { 'group:room': 20 })).toEqual({ 'group:room': 1 });
  });
});