import { describe, expect, it } from 'vitest';
import { alertsAccount, applyMention, mentionQuery, mentionsAccount, parseMentions, rankMentionCandidates } from '@/lib/cryptMentions';
import { encodeReply } from '@/lib/cryptReply';
import { unreadReplies } from '@/lib/cryptUnread';
import { saveReplyViews } from '@/lib/cryptReplyViews';
import { encodeRain, makeRain, parseRainCommand } from '@/lib/cryptRain';

describe('WAX account mentions', () => {
  it.each(['cheese', 'hole', 'xcheese'])('alerts exact %s rain recipients, not other room members', token => {
    const text = encodeRain(makeRain(parseRainCommand(`/rain 50 ${token} 2`), ['eventhorizon', 'qu.ug.wam']));
    expect(alertsAccount(text, 'eventhorizon')).toBe(true);
    expect(alertsAccount(text, 'qu.ug.wam')).toBe(true);
    expect(alertsAccount(text, 'qu.ug')).toBe(false);
    expect(alertsAccount(text, 'alice')).toBe(false);
  });
  it('counts unseen incoming rain cards once and respects seen receipts and read markers', () => {
    const text = encodeRain(makeRain(parseRainCommand('/rain 50 2'), ['eventhorizon', 'qu.ug.wam']));
    saveReplyViews('eventhorizon', { 'group:rainroom': { pending: ['pending-rain'], seen: ['seen-rain'] } });
    const row = { from: 'bob', to: 'eosio.null', time: 10, group: null, igroup: 'rainroom', text, missing: 0 };
    expect(unreadReplies([
      { ...row, key: 'pending-rain' }, { ...row, key: 'seen-rain', time: 30 },
      { ...row, key: 'old-rain' }, { ...row, key: 'own-rain', from: 'eventhorizon', time: 30 },
      { ...row, key: 'missing-rain', missing: 1, time: 30 },
    ], 'eventhorizon', { 'group:rainroom': 20 })).toEqual({ 'group:rainroom': 1 });
  });
  it('does not alert from a quoted or malformed rain card', () => {
    const text = encodeRain(makeRain(parseRainCommand('/rain 50 1'), ['alice']));
    expect(alertsAccount(encodeReply({ author: 'bob', time: 1, quote: text }, 'hello'), 'alice')).toBe(false);
    expect(alertsAccount('\u0007RAIN1:{"token":"cheese","recipients":[{"account":"alice","amount":"invalid"}]}', 'alice')).toBe(false);
  });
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
  it('finds the partial at the caret under the same boundary rules as sent mentions', () => {
    expect(mentionQuery('hi @eve', 7)).toEqual({ start: 3, end: 7, query: 'eve' });
    expect(mentionQuery('@', 1)).toEqual({ start: 0, end: 1, query: '' });
    expect(mentionQuery('hi @qu.ug and more', 9)).toEqual({ start: 3, end: 9, query: 'qu.ug' });
    expect(mentionQuery('hi @evxyz', 6)).toEqual({ start: 3, end: 9, query: 'ev' });
    for (const [t, c] of [['a@eve', 5], ['@@eve', 5], ['https://x.io/?to=@eve', 21], ['hi @eve ', 8], ['hi eve', 6], ['@abcdefghijklm', 14]] as const)
      expect(mentionQuery(t, c)).toBeNull();
  });
  it('ranks account prefixes, then name words, then substrings, and drops non-matches', () => {
    const people = [{ account: 'bob', name: 'Eve Adams' }, { account: 'steve', name: 'steve' }, { account: 'eventhorizon', name: 'EH' }, { account: 'carol', name: 'Carol' }];
    expect(rankMentionCandidates('ev', people).map(p => p.account)).toEqual(['eventhorizon', 'bob', 'steve']);
    expect(rankMentionCandidates('', people).map(p => p.account)).toEqual(['bob', 'steve', 'eventhorizon', 'carol']);
    expect(rankMentionCandidates('', people, 2)).toHaveLength(2);
    expect(rankMentionCandidates('zz', people)).toEqual([]);
  });
  it('inserts the exact account with a single space and a mention the parser accepts', () => {
    const a = applyMention('hi @ev there', mentionQuery('hi @ev there', 6)!, 'eventhorizon');
    expect(a).toEqual({ text: 'hi @eventhorizon there', caret: 17 });
    const b = applyMention('@qu', mentionQuery('@qu', 3)!, 'qu.ug.wam');
    expect(b).toEqual({ text: '@qu.ug.wam ', caret: 11 });
    expect(parseMentions(b.text).map(m => m.account)).toEqual(['qu.ug.wam']);
  });
});
