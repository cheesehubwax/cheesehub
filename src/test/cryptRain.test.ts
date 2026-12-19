import { describe, it, expect } from 'vitest';
import { buildRainTransfers, encodeRain, makeRain, orderRainMessages, parseRain, parseRainCommand, rainChatters, rainTotal, verifyRain } from '@/lib/cryptRain';
import { buildSendMessageActions, routeCryptActions } from '@/lib/cheeseCrypt';
import { sponsorCryptActions } from '@/lib/cryptSponsor';
describe('multi-token rain', () => {
  it('places the matching command before its completed card without changing identities', () => {
    const card = {from:'alice',txId:'rain-tx',text:encodeRain(makeRain(parseRainCommand('/rain 50 4'), ['bob','carol']))};
    const command = {from:'alice',txId:'rain-tx',text:'/rain 50 4'};
    expect(orderRainMessages([card,command])).toEqual([command,card]);
    expect(orderRainMessages([command,card])[0]).toBe(command);
    for (const other of [{...command,from:'bob'},{...command,txId:'other'},{...command,text:'/rain 51 4'}]) {
      expect(orderRainMessages([card,other])).toEqual([card,other]);
    }
  });
  it.each(['/rain 50 4','/rain 50 cheese 4','/RAIN 50 ChEeSe 4'])('defaults and parses case-insensitively: %s', s => {
    expect(parseRainCommand(s)).toEqual({ token: 'cheese', units: 500000n, spots: 4 });
  });
  it('supports lowercase HOLE and xCHEESE with exact precision', () => {
    expect(parseRainCommand('/rain 0.00000004 hole 4').units).toBe(4n);
    expect(parseRainCommand('/rain 50 xcheese 4').token).toBe('xcheese');
  });
  it.each(['/rain 0 4','/rain -1 4','/rain 1 wax 4','/rain 1 0','/rain 1 21','/rain 0.0001 2','/rain 1.00001 cheese 4','/rain 1.000000001 hole 4'])('rejects invalid commands %s', s => expect(() => parseRainCommand(s)).toThrow());
  it('splits 50 CHEESE among four recipients as 12.5 each', () => {
    const rain = makeRain(parseRainCommand('/rain 50 4'), ['bob','carol','dave','erin']);
    expect(rain.recipients.map(r => r.amount)).toEqual(Array(4).fill('12.5000'));
    expect(rainTotal(rain)).toBe('50.0000');
    expect(parseRain(encodeRain(rain))).toEqual(rain);
  });
  it('preserves the full pot with indivisible integer remainders and fewer recipients', () => {
    const rain = makeRain(parseRainCommand('/rain 1 4'), ['bob','carol','dave']);
    expect(rain.recipients.map(r => r.amount)).toEqual(['0.3334','0.3333','0.3333']);
    expect(rainTotal(rain)).toBe('1.0000');
    expect(() => makeRain(parseRainCommand('/rain 1 4'), [])).toThrow();
  });
  it('finds latest unique authors without a time window and excludes controls, sender and ineligible members', () => {
    const rows = [ ['bob',100,'hello'],['bob',90,'again'],['alice',85,'hi'],['carol',80,'\u0006R2:notice'],['mallory',75,'hi'],['carol',1,'old'],['dave',0,'ancient'] ].map(([from,time,text]) => ({ from: String(from), time: Number(time), text: String(text) }));
    expect(rainChatters(rows, 'alice', new Set(['bob','carol','dave']), 3)).toEqual(['bob','carol','dave']);
  });
  it('skips unreadable and collapsed messages', () => {
    expect(rainChatters([{ from: 'bob',time: 10,text:'hi',collapsed:{} },{ from:'carol',time:1,text:'hi',missing:1 }], 'alice',new Set(['bob','carol']),2)).toEqual([]);
  });
  it('rejects duplicate and malformed wire recipients', () => {
    expect(parseRain('\u0007RAIN1:' + JSON.stringify({token:'cheese',recipients:[{account:'bob',amount:'1.0000'},{account:'bob',amount:'1.0000'}]}))).toBeNull();
    expect(parseRain('\u0007RAIN1:{"token":"__proto__","recipients":[]}')).toBeNull();
  });
  it.each(['cheese','hole','xcheese'])('keeps %s rain funds direct beside routed message fees', token => {
    const rain = makeRain(parseRainCommand(`/rain 50 ${token} 4`), ['bob','carol','dave','erin']);
    const auth = [{actor:'alice',permission:'active'}];
    const direct = buildRainTransfers('alice',rain,auth);
    const actions = [...direct, ...routeCryptActions(buildSendMessageActions('alice','eosio.null','CRYPT2:x',auth))] as any[];
    expect(actions.slice(0,4)).toEqual(direct);
    expect(actions[4].data.to).toBe('crypt.cheese');
    expect(actions[4].data.quantity).toBe('0.0101 CHEESE');
    expect(actions[5].name).toBe('sendmsg');
    expect(sponsorCryptActions(actions, 999999)).toBe(actions);
    const raw = direct.map(a => ({act:a}));
    expect(verifyRain('alice',rain,raw)).toBe(true);
    expect(verifyRain('alice',rain,raw.slice(1))).toBe(false);
    expect(verifyRain('mallory',rain,raw)).toBe(false);
    expect(verifyRain('alice',rain,raw.map(a => ({act:{...a.act,account:'wrong'}})))).toBe(false);
  });
});
