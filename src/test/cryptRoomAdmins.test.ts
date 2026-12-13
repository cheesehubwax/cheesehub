import { describe, expect, it } from 'vitest';
import { generateKey } from '@/lib/cheeseCrypt';
import { encodeAdmin, encodeCollapse, encodeModeration, encodeNotice, encodeReadmit, encodePolicySnapshot, encodeRoomPolicy, parseCg2, type Cg2Event, type InviteGroup } from '@/lib/cryptInviteGroups';
import { applyCollapses, collapsedKeys, deriveModeration, restrictedAt, roomRole } from '@/lib/cryptModeration';
import { editTarget } from '@/lib/cryptEdits';
import { encodeReply, parseReply } from '@/lib/cryptReply';
import type { ConversationEntry } from '@/lib/cryptGroups';

const keys = Object.fromEntries(['alice', 'bob', 'carol', 'dave', 'erin'].map(a => [a, generateKey(a)]));
const id = '0123456789abcdef';
// alice owns; bob is a founding member; carol, dave, erin joined after the room went public.
const g: InviteGroup = { id, name: 'room', created: 1, creator: 'alice', members: Object.values(keys).map(k => ({ account: k.account, publicKey: k.publicKey })) };
const ME = 'bob';
const ev = (payload: string, time: number, from = 'alice'): Cg2Event => {
  const control = parseCg2(payload);
  if (!control) throw new Error('bad control');
  return { key: `${time}`, txId: `${time}`, time, from, to: ME, usedKey: keys[from].publicKey, control };
};
const policy = ev(encodeRoomPolicy(id, true, ['alice', 'bob']), 1000);
const appoint = ev(encodeAdmin(id, 'dave', true), 1500);
const derive = (...events: Cg2Event[]) => deriveModeration([policy, ...events], { [id]: g }, ME)[id];
const row = (from: string, time: number, text = `hello from ${from}`): ConversationEntry => ({ key: `${from}${time}`, txId: `t${time}`, time, text, from, to: ME, group: null, igroup: id, parts: 1, missing: 0 });

describe('public-room admins', () => {
  it('only the owner can appoint or dismiss admins', () => {
    expect(derive(appoint).admins).toEqual(['dave']);
    expect(derive(ev(encodeAdmin(id, 'carol', true), 1500, 'dave')).admins).toEqual([]);
    expect(derive(appoint, ev(encodeAdmin(id, 'dave', false), 1600)).admins).toEqual([]);
    expect(roomRole(derive(appoint), g, 'dave', 2000)).toBe('admin');
    expect(roomRole(derive(appoint), g, 'carol', 2000)).toBe('member');
  });
  it('admins can mute founding and regular members but never the owner', () => {
    const s = derive(appoint, ev(encodeModeration(id, 'bob', 15), 2000, 'dave'), ev(encodeModeration(id, 'carol', 60), 2000, 'dave'), ev(encodeModeration(id, 'alice', 15), 2000, 'dave'));
    expect(restrictedAt(s, 'bob', 2001)).toBe(true);
    expect(restrictedAt(s, 'carol', 2001)).toBe(true);
    expect(restrictedAt(s, 'alice', 2001)).toBe(false);
  });
  it('admins cannot ban anyone', () => {
    expect(derive(appoint, ev(encodeModeration(id, 'carol'), 2000, 'dave')).bans).toEqual({});
  });
  it('regular members and dismissed admins cannot moderate', () => {
    expect(derive(ev(encodeModeration(id, 'carol', 15), 2000, 'dave')).mutes).toEqual({});
    expect(derive(appoint, ev(encodeAdmin(id, 'dave', false), 1600), ev(encodeModeration(id, 'carol', 15), 2000, 'dave')).mutes).toEqual({});
  });
  it('admin mutes made before dismissal stay in place', () => {
    const s = derive(appoint, ev(encodeModeration(id, 'carol', 15), 2000, 'dave'), ev(encodeAdmin(id, 'dave', false), 3000));
    expect(restrictedAt(s, 'carol', 3001)).toBe(true);
  });
  it('a removed admin loses the role', () => {
    expect(derive(appoint, ev(encodeModeration(id, 'dave'), 2000)).admins).toEqual([]);
  });
  it('leaving relinquishes admin authority without undoing earlier moderation', () => {
    const s = derive(appoint,
      ev(encodeModeration(id, 'carol', 15), 1800, 'dave'),
      ev(encodeNotice('leave', id), 2000, 'dave'),
      ev(encodeModeration(id, 'erin', 15), 2100, 'dave'));
    expect(roomRole(s, g, 'dave', 2200)).toBe('member');
    expect(restrictedAt(s, 'carol', 2200)).toBe(true);
    expect(s.mutes.erin).toBeUndefined();
  });
  it('readmission and joining never restore a departed admin; fresh promotion does', () => {
    const events = [appoint, ev(encodeNotice('leave', id), 2000, 'dave'),
      ev(encodeReadmit(id, 'dave'), 2500), ev(encodeNotice('joined', id), 2600, 'dave')];
    expect(derive(...events).admins).toEqual([]);
    expect(derive(...events, ev(encodeAdmin(id, 'dave', true), 3000)).admins).toEqual(['dave']);
    expect(derive(...events, ev(encodeAdmin(id, 'dave', true), 3000), ev(encodeNotice('leave', id), 3100, 'dave')).admins).toEqual([]);
  });
  it('a founder keeps permanent protection across repeated departures and rejoins, not admin status', () => {
    const s = derive(ev(encodeAdmin(id, 'bob', true), 1500),
      { ...ev(encodeNotice('leave', id), 2000, 'bob'), to: 'alice', usedKey: keys.alice.publicKey },
      ev(encodeReadmit(id, 'bob'), 2500),
      { ...ev(encodeNotice('joined', id), 2600, 'bob'), to: 'alice', usedKey: keys.alice.publicKey },
      { ...ev(encodeNotice('leave', id), 3000, 'bob'), to: 'alice', usedKey: keys.alice.publicKey },
      ev(encodeReadmit(id, 'bob'), 3500));
    expect(s.protected).toEqual(['alice', 'bob']);
    expect(roomRole(s, g, 'bob', 4000)).toBe('member');
  });
  it('ignores a leave opened with an untrusted member key', () => {
    const leave = { ...ev(encodeNotice('leave', id), 2000, 'dave'), usedKey: keys.erin.publicKey };
    expect(derive(appoint, leave).admins).toEqual(['dave']);
  });
  it('readmission policy cannot resurrect an appointment from before departure', () => {
    const invite: Cg2Event = { ...ev(encodeAdmin(id, 'dave', true), 4000), txId: 'readmission', control: { kind: 'invite', invite: g } };
    const snap = { ...ev(encodePolicySnapshot(id, ['alice', 'bob'], [], [], ['dave']), 4000), txId: 'readmission' };
    const readmit = { ...ev(encodeReadmit(id, ME), 4000), txId: 'readmission' };
    const original = { ...invite, time: 500, txId: 'original' };
    const events = [original, appoint, ev(encodeNotice('leave', id), 2000, 'dave'), invite, snap, readmit];
    expect(derive(...events).admins).toEqual([]);
    expect(derive(...events, ev(encodeAdmin(id, 'dave', true), 5000)).admins).toEqual(['dave']);
  });
  it('newcomer policy excludes departed admins while retaining founder protection', () => {
    const invite: Cg2Event = { ...ev(encodeAdmin(id, 'bob', true), 4000), txId: 'join', control: { kind: 'invite', invite: g } };
    const snap = { ...ev(encodePolicySnapshot(id, ['alice', 'bob'], [], [], ['bob'], ['bob']), 4000), txId: 'join' };
    const s = deriveModeration([invite, snap], { [id]: g }, ME)[id];
    expect(s.admins).toEqual([]);
    expect(s.protected).toEqual(['alice', 'bob']);
  });
});

describe('collapsing messages', () => {
  const carolMsg = row('carol', 1800), bobMsg = row('bob', 1800), aliceMsg = row('alice', 1800);
  const collapse = (m: ConversationEntry, by: string, at = 2000) => ev(encodeCollapse(id, m.from, editTarget(m)), at, by);
  it('admins collapse post-public members only; never founders or the owner', () => {
    const s = derive(appoint, collapse(carolMsg, 'dave'), collapse(bobMsg, 'dave', 2001), collapse(aliceMsg, 'dave', 2002));
    expect([...collapsedKeys([carolMsg, bobMsg, aliceMsg], { [id]: s }).keys()]).toEqual([carolMsg.key]);
  });
  it('the owner can collapse founding members’ messages', () => {
    const s = derive(collapse(bobMsg, 'alice'));
    expect(collapsedKeys([bobMsg], { [id]: s }).get(bobMsg.key)).toEqual({ by: 'alice', at: 2000 });
  });
  it('regular members cannot collapse, and a collapse cannot target a later message', () => {
    expect(collapsedKeys([carolMsg], { [id]: derive(collapse(carolMsg, 'erin')) }).size).toBe(0);
    const late = { ...carolMsg, time: 5000 };
    expect(collapsedKeys([late], { [id]: derive(ev(encodeCollapse(id, 'carol', editTarget(late)), 2000)) }).size).toBe(0);
  });
  it('collapsed messages are flagged and quotes of them are stripped', () => {
    const s = derive(collapse(carolMsg, 'alice'));
    const reply = row('bob', 3000, encodeReply({ author: 'carol', time: 1800, quote: 'hello from carol' }, 'reply'));
    const out = applyCollapses([carolMsg, reply], collapsedKeys([carolMsg, reply], { [id]: s }));
    expect(out[0].collapsed?.by).toBe('alice');
    expect(parseReply(out[1].text)?.quote).toBe('');
  });
  it('a newcomer bootstrap carries the current admins', () => {
    const invite: Cg2Event = { ...ev(encodeAdmin(id, 'dave', true), 4000), txId: 'join', control: { kind: 'invite', invite: g } };
    const snap = { ...ev(encodePolicySnapshot(id, ['alice', 'bob'], [], [], ['dave']), 4000), txId: 'join' };
    expect(deriveModeration([invite, snap], { [id]: g }, ME)[id].admins).toEqual(['dave']);
  });
});
