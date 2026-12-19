import { it, expect } from 'vitest';
import { findRainRecipients } from '@/lib/cryptRainHistory';
const action = (who: string, time: number, i: number) => ({ '@timestamp':new Date(time).toISOString().replace(/Z$/,''),trx_id:String(i),act:{account:'cheeseburger', name:'transfer',authorization:[{actor:who}],data:{from:who,to:'alice',memo:`CRYPT1:${i}`,quantity:'0.0001 CHEESE'}} });
const decode = (rows: any[]) => rows.map(r => ({from:r.from,time:r.time,text:'hello'}));
it('searches more than four pages into old history with no age cutoff', async () => {
  let calls = 0;
  const accounts = await findRainRecipients({account:'alice',maximum:false,spots:2,eligible:new Set(['bob','carol']),seed:[],decode,cancelled:()=>false,
    fetchPage: async q => {
      if (q.includes('account=crypt.cheese')) return [];
      calls++;
      if (calls === 6) return [action('carol',1,9999)];
      return Array.from({length:100},(_,i) => action(calls === 1 && i === 0 ? 'bob' : 'outsider', 1000000 - calls*1000-i, calls*100+i));
    }});
  expect(accounts).toEqual(['bob','carol']);expect(calls).toBe(6);
});
it('uses only account-blind queries in Maximum and reports available recipients on exhaustion', async () => {
  const queries:string[]=[];
  const r=await findRainRecipients({account:'alice',maximum:true,spots:4,eligible:new Set(['bob']),seed:[],decode,cancelled:()=>false,fetchPage:async q=>{queries.push(q);return [];}});
  expect(r).toEqual([]);expect(queries.every(q=>q.startsWith('account=crypt.cheese&'))).toBe(true);
});
it('fails closed on network failures and cursor stalls instead of paying a guessed set', async () => {
  const opts={account:'alice',maximum:true,spots:2,eligible:new Set(['bob']),seed:[],decode,cancelled:()=>false};
  await expect(findRainRecipients({...opts,fetchPage:async()=>{throw new Error('offline');}})).rejects.toThrow('offline');
  await expect(findRainRecipients({...opts,fetchPage:async()=>Array.from({length:100},(_,i)=>action('outsider',1000,i))})).rejects.toThrow('stalled');
});
it('cancels before querying if the user leaves or locks the chat', async () => {
  await expect(findRainRecipients({account:'alice',maximum:true,spots:2,eligible:new Set(),seed:[],decode,cancelled:()=>true})).rejects.toThrow('cancelled');
});
