import { saveKey } from './cryptLockedFixture';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { generateKey, encryptMemo, splitMessage, expandRouterActions } from '@/lib/cheeseCrypt';
import { decodeConversations } from '@/lib/cryptGroups';
import { orderRainMessages, parseRain } from '@/lib/cryptRain';
import { encodeGroupText, encodeRoomKeyControl, saveInvites } from '@/lib/cryptInviteGroups';
import { decodeRoomStream, newRoomKeyBytes } from '@/lib/cryptRoomKey';
import { Messenger } from '@/pages/CheeseCrypt';
const calls = vi.hoisted(() => ({ fetch: vi.fn(), transact: vi.fn(), find: vi.fn(), balance: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cryptRainHistory', () => ({ findRainRecipients: calls.find }));
vi.mock('@/lib/cryptChainRead', async original => ({ ...await original<typeof import('@/lib/cryptChainRead')>(), cryptChainPost: calls.balance }));
vi.mock('@/lib/cryptSponsor', async original => ({ ...await original<typeof import('@/lib/cryptSponsor')>(), fetchSponsorBudget: async () => ({dailyLimit:2000000,windowStart:Math.floor(Date.now()/1000),spent:0,sponsorBalance:2000000,funder:'funder',enabled:true}) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), CRYPT_ROUTER_ENABLED:true, fetchMessages:calls.fetch, fetchRoomStream:async()=>[],fetchMessageDelta:async (_a:string,cursor:number)=>({rows:await calls.fetch(),cursor,complete:true}),fetchRoomMemos:async()=>[],lookupPublishedKey:async()=>null }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(),recallVault:async()=>null }));
const alice=generateKey('alice'), bob=generateKey('bob'), carol=generateKey('carol');
const id='0123456789abcdef', at=Date.now()-60000;
beforeEach(async()=>{
  localStorage.clear();vi.clearAllMocks();await saveKey(alice);
  saveInvites('alice',{[id]:{id,name:'Rain room',creator:'alice',created:at-1000,members:[alice,bob,carol].map(k=>({account:k.account,publicKey:k.publicKey}))}});
  calls.fetch.mockResolvedValue([bob,carol].flatMap(k=>splitMessage(encodeGroupText(id,`hello from ${k.account}`)).map(p=>({from:k.account,to:'alice',time:at,txId:k.account+'msg',quantity:'0.0001 CHEESE',memo:encryptMemo(p,alice.publicKey,k.secretKey)}))));
  calls.find.mockResolvedValue(['bob','carol']);
  calls.balance.mockImplementation(async (_p:string,b:{symbol:string})=>[`1000.${b.symbol==='HOLE'?'00000000':'0000'} ${b.symbol}`]);
  calls.transact.mockResolvedValue({success:true,txId:'rain-tx'});
});
const mount=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Messenger account="alice" session={{actor:'alice',walletPlugin:{id:'anchor'},permissionLevel:{actor:'alice',permission:'active'}} as unknown as Session}/></QueryClientProvider>);
async function preview(command:string) {
  mount();fireEvent.click(await screen.findByRole('button',{name:/Rain room/}));
  await screen.findByText('hello from bob');
  const textbox=screen.getByPlaceholderText('Message group');
  fireEvent.change(textbox,{target:{value:command}});
  fireEvent.click(screen.getByRole('button',{name:/^Send$/}));
  return screen.findByRole('dialog',{name:'🌧️ Make it rain?'});
}
it.each([['cheese','cheeseburger','12.5000 CHEESE'],['hole','hole.cheese','12.50000000 HOLE'],['xcheese','x.cheese','12.5000 XCHEESE']])('previews and sends %s directly with paid routed announcement',async(token,contract,quantity)=>{
  const dialog=await preview(`/rain 25 ${token} 2`);
  expect(calls.transact).not.toHaveBeenCalled();
  expect(within(dialog).getByText(`@bob — ${quantity}`)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button',{name:'Rain & send'}));
  await waitFor(()=>expect(calls.transact).toHaveBeenCalledTimes(1));
  const actions=calls.transact.mock.calls[0][0];
  expect(actions[0].data.to).toBe('crypt.cheese');
  expect(actions[1].name).toBe('sendmsg');
  expect(actions.slice(2,4).map((a:any)=>a.account)).toEqual([contract,contract]);
  expect(actions[2].data).toMatchObject({from:'alice',to:'bob',quantity});
  expect(actions[4].data.to).toBe('crypt.cheese');
  expect(actions[5].name).toBe('sendmsg');
  const memos = expandRouterActions('rain-tx', Date.now(), actions.map((act:any)=>({act})));
  const decoded = orderRainMessages(decodeConversations(memos.reverse(), bob, {}, Date.now(), [{account:'alice',publicKey:alice.publicKey,groupId:id}]));
  expect(decoded).toHaveLength(2);
  expect(decoded[0].text).toBe(`/rain 25 ${token} 2`);
  expect(parseRain(decoded[1].text)?.recipients).toEqual([{account:'bob',amount:quantity.split(' ')[0]},{account:'carol',amount:quantity.split(' ')[0]}]);
  expect(actions.every((a:any)=>a.name!=='sendfree')).toBe(true);
});
it('blocks insufficient balances before signing',async()=>{
  calls.balance.mockResolvedValue(['0.0001 CHEESE']);
  const dialog=await preview('/rain 25 2');fireEvent.click(within(dialog).getByRole('button',{name:'Rain & send'}));
  expect(await screen.findByText('Your message was not sent. Not enough CHEESE for the rain and message fee.')).toBeInTheDocument();
  expect(calls.transact).not.toHaveBeenCalled();
});
it('lets the sender cancel without payment',async()=>{
  const dialog=await preview('/rain 25 2');fireEvent.click(within(dialog).getByRole('button',{name:/^Cancel$/}));
  expect(calls.transact).not.toHaveBeenCalled();
});

it('does not publish a local receipt or clear the command after declined payment',async()=>{
  calls.transact.mockResolvedValue({success:false,error:{message:'Payment declined'}});
  const dialog=await preview('/rain 25 2');fireEvent.click(within(dialog).getByRole('button',{name:'Rain & send'}));
  expect(await screen.findByText('Your message was not sent. Payment declined')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('Message group')).toHaveValue('/rain 25 2');
  expect(screen.queryByText(/made it rain/)).not.toBeInTheDocument();
});

it('posts a one-person shared-key rain command before its short receipt to eosio.null',async()=>{
  const roomKey={room:id,epoch:1,key:newRoomKeyBytes(),since:at};
  saveInvites('alice',{[id]:{id,name:'Rain room',creator:'alice',created:at-1000,publicRoom:true,members:[alice,bob].map(k=>({account:k.account,publicKey:k.publicKey}))}});
  const previous=await calls.fetch();
  calls.fetch.mockResolvedValue([...previous,{from:'alice',to:'bob',time:at,txId:'room-key',quantity:'0.0001 CHEESE',memo:encryptMemo(encodeRoomKeyControl(id,1,roomKey.key),bob.publicKey,alice.secretKey)}]);
  calls.find.mockResolvedValue(['bob']);
  const dialog=await preview('/rain 1 1');fireEvent.click(within(dialog).getByRole('button',{name:'Rain & send'}));
  await waitFor(()=>expect(calls.transact).toHaveBeenCalledTimes(1));
  const actions=calls.transact.mock.calls[0][0];
  const sends=actions.filter((a:any)=>a.name==='sendmsg');
  expect(sends).toHaveLength(2);
  expect(sends.map((a:any)=>a.data.copies.map((c:any)=>c.to))).toEqual([['eosio.null'],['eosio.null']]);
  const rows=expandRouterActions('rain-tx',Date.now(),actions.map((act:any)=>({act})));
  const invites={[id]:{id,name:'Rain room',creator:'alice',created:at-1000,publicRoom:true,members:[alice,bob].map(k=>({account:k.account,publicKey:k.publicKey}))}};
  const decoded=orderRainMessages(decodeRoomStream(rows.reverse(),[roomKey],invites,'bob'));
  expect(decoded.map(m=>m.text)).toEqual(['/rain 1 1','\u0007RAIN1:{"token":"cheese","recipients":[{"account":"bob","amount":"1.0000"}]}']);
  expect(new Set(decoded.map(m=>m.key)).size).toBe(2);
});

it('blocks a HOLE rain when the separate CHEESE message-fee balance is insufficient',async()=>{
  calls.balance.mockImplementation(async (_p:string,b:{symbol:string})=>[b.symbol==='HOLE'?'100.00000000 HOLE':'0.0000 CHEESE']);
  const dialog=await preview('/rain 25 hole 2');fireEvent.click(within(dialog).getByRole('button',{name:'Rain & send'}));
  expect(await screen.findByText('Your message was not sent. Not enough CHEESE for the rain and message fee.')).toBeInTheDocument();
  expect(calls.transact).not.toHaveBeenCalled();
});
