export type FlowKind = 'nulled' | 'liquidity' | 'power' | 'stake' | 'swap' | 'source' | 'neutral';
export interface MapNode { id: string; name: string; caption: string; x: number; y: number; kind: FlowKind }
export interface MapRoute { from: string; to: string; label: string; kind: FlowKind; allocations?: { source: string; label: string }[] }
export function selectMapRoutes(routes: MapRoute[], selected: string): MapRoute[] {
  if (selected === 'all') return routes;
  return routes.flatMap(route => {
    if (route.from === selected || route.to === selected) return [route];
    const allocations = route.allocations?.filter(allocation => allocation.source === selected);
    return allocations?.length ? [{ ...route, allocations }] : [];
  });
}
export const FLOW_LEGEND: [FlowKind, string][] = [
  ['nulled', 'Nulled'], ['liquidity', 'Liquidity'], ['power', 'PowerUp'],
  ['stake', 'Stake'], ['swap', 'Swap'], ['source', 'Source'],
];
export const protocolNodes: MapNode[] = [
  { id: 'user', name: 'User', caption: 'Payment sender', x: 85, y: 355, kind: 'source' },
  { id: 'sponsor', name: 'Funder', caption: 'Sponsor deposit', x: 85, y: 110, kind: 'source' },
  { id: 'cheesebannad', name: 'cheesebannad', caption: 'CHEESEAds', x: 315, y: 110, kind: 'source' },
  { id: 'cheeseburner', name: 'cheeseburner', caption: 'CHEESENull', x: 550, y: 110, kind: 'nulled' },
  { id: 'cheesepowerz', name: 'cheesepowerz', caption: 'CHEESEUp', x: 785, y: 110, kind: 'power' },
  { id: 'ram.chz', name: 'ram.chz', caption: 'CHEESERam', x: 315, y: 355, kind: 'stake' },
  { id: 'crypt.cheese', name: 'crypt.cheese', caption: 'CHEESECrypt', x: 315, y: 600, kind: 'source' },
  { id: 'cheesefeefee', name: 'cheesefeefee', caption: 'Creation fees', x: 550, y: 600, kind: 'source' },
  { id: 'eosio.null', name: 'eosio.null', caption: 'Nulled · excluded', x: 1020, y: 110, kind: 'nulled' },
  { id: 'xcheeseliqst', name: 'xcheeseliqst', caption: 'Liquidity', x: 1020, y: 355, kind: 'liquidity' },
  { id: 'eosio', name: 'eosio', caption: 'WAX system', x: 785, y: 600, kind: 'stake' },
  { id: 'swap.alcor', name: 'swap.alcor', caption: 'DEX pools', x: 785, y: 355, kind: 'swap' },
];
export const protocolRoutes: MapRoute[] = [
  { from: 'user', to: 'cheesebannad', label: 'WAX · banner rental', kind: 'source' },
  { from: 'cheesebannad', to: 'cheeseburner', label: '10% of rental WAX', kind: 'stake' },
  { from: 'cheesebannad', to: 'cheesepowerz', label: '20% of rental WAX', kind: 'power' },
  { from: 'cheesebannad', to: 'ram.chz', label: '20% of rental WAX · RAM reserve', kind: 'stake' },
  { from: 'cheesebannad', to: 'swap.alcor', label: '50% of rental WAX + rounding remainder · buy CHEESE', kind: 'swap' },
  { from: 'eosio', to: 'cheeseburner', label: 'WAX · claimed vote rewards', kind: 'source' },
  { from: 'cheeseburner', to: 'eosio', label: '20% of claimed WAX · own CPU stake', kind: 'stake' },
  { from: 'cheeseburner', to: 'cheesepowerz', label: '5% of claimed WAX', kind: 'power' },
  { from: 'cheeseburner', to: 'swap.alcor', label: '75% of claimed WAX · buy CHEESE', kind: 'swap' },
  { from: 'user', to: 'cheesepowerz', label: 'CHEESE · CPU/NET request', kind: 'source' },
  { from: 'cheesepowerz', to: 'eosio.null', label: '100% of user CHEESE', kind: 'nulled' },
  { from: 'cheesepowerz', to: 'eosio', label: 'WAX reserve · powerup for recipient', kind: 'power' },
  { from: 'eosio', to: 'cheesepowerz', label: 'WAX · own vote rewards', kind: 'source' },
  { from: 'cheesepowerz', to: 'eosio', label: 'Liquid WAX above 400 · own CPU compound', kind: 'stake' },
  { from: 'user', to: 'ram.chz', label: 'CHEESE · RAM buy or payout-pool donation; RAM bytes · sell', kind: 'source' },
  { from: 'ram.chz', to: 'eosio.null', label: '80% of RAM-buy CHEESE + rounding remainder', kind: 'nulled' },
  { from: 'ram.chz', to: 'xcheeseliqst', label: '20% of RAM-buy CHEESE', kind: 'liquidity' },
  { from: 'ram.chz', to: 'eosio', label: 'WAX reserve · buyram for recipient; RAM · sellram', kind: 'power' },
  { from: 'eosio', to: 'ram.chz', label: 'WAX · RAM sale proceeds / own vote rewards', kind: 'source' },
  { from: 'ram.chz', to: 'eosio', label: '25% of RAM-sale WAX · own CPU stake', kind: 'stake' },
  { from: 'ram.chz', to: 'cheesepowerz', label: '25% of RAM-sale WAX', kind: 'power' },
  { from: 'ram.chz', to: 'cheeseburner', label: '25% of RAM-sale WAX', kind: 'stake' },
  { from: 'ram.chz', to: 'swap.alcor', label: '25% of RAM-sale WAX · buy CHEESE', kind: 'swap' },
  { from: 'swap.alcor', to: 'eosio.null', label: 'Bought CHEESE', kind: 'nulled', allocations: [
    { source: 'cheesebannad', label: '66% of bought CHEESE' },
    { source: 'cheeseburner', label: '85% of bought CHEESE' },
    { source: 'ram.chz', label: '100% of CHEESE bought with the 25% RAM-sale WAX' },
  ] },
  { from: 'swap.alcor', to: 'xcheeseliqst', label: 'Bought CHEESE', kind: 'liquidity', allocations: [
    { source: 'cheesebannad', label: '34% of bought CHEESE' },
    { source: 'cheeseburner', label: '15% of bought CHEESE' },
  ] },
  { from: 'sponsor', to: 'crypt.cheese', label: 'CHEESE · sponsor deposit (funder only)', kind: 'source' },
  { from: 'user', to: 'crypt.cheese', label: 'Paid fees · voice, joins, keys, listings or paid fallback', kind: 'source' },
  { from: 'crypt.cheese', to: 'eosio.null', label: '80% of fee · sponsor pays free messages, sender pays paid fees', kind: 'nulled' },
  { from: 'crypt.cheese', to: 'xcheeseliqst', label: '20% of fee · sponsor pays free messages, sender pays paid fees', kind: 'liquidity' },
  { from: 'user', to: 'cheesefeefee', label: 'Creation fee · CHEESE path or 265 WAX path', kind: 'source' },
  { from: 'cheesefeefee', to: 'eosio.null', label: '66% of CHEESE-path creation fee', kind: 'nulled' },
  { from: 'cheesefeefee', to: 'xcheeseliqst', label: '34% of CHEESE-path creation fee', kind: 'liquidity' },
  { from: 'cheesefeefee', to: 'cheeseburner', label: '50 WAX · WAX-path creation fee', kind: 'stake' },
  { from: 'cheesefeefee', to: 'swap.alcor', label: '215 WAX · buy WAXDAO for user (pool 1236)', kind: 'swap' },
];
export const partnerNodes: MapNode[] = [
  { id: 'user', name: 'User', caption: 'Creator / sender', x: 85, y: 355, kind: 'source' },
  { id: 'waxdaoescrow', name: 'waxdaoescrow', caption: 'CHEESEDrip', x: 320, y: 110, kind: 'source' },
  { id: 'waxdaolocker', name: 'waxdaolocker', caption: 'CHEESELock', x: 550, y: 110, kind: 'source' },
  { id: 'farms.waxdao', name: 'farms.waxdao', caption: 'CHEESEFarm', x: 320, y: 355, kind: 'stake' },
  { id: 'dao.waxdao', name: 'dao.waxdao', caption: 'CHEESEDao', x: 550, y: 355, kind: 'source' },
  { id: 'nfthivedrops', name: 'nfthivedrops', caption: 'CHEESEDrops', x: 320, y: 600, kind: 'source' },
  { id: 'atomicassets', name: 'atomicassets', caption: 'NFT transfers', x: 785, y: 600, kind: 'neutral' },
  { id: 'cheesefeefee', name: 'cheesefeefee', caption: 'Creation fees', x: 785, y: 355, kind: 'source' },
];
export const partnerRoutes: MapRoute[] = [
  { from: 'user', to: 'waxdaoescrow', label: 'Tokens · scheduled drip deposit', kind: 'source' },
  { from: 'user', to: 'waxdaolocker', label: 'Tokens / LP positions · timed lock', kind: 'source' },
  { from: 'user', to: 'farms.waxdao', label: 'Reward tokens · farm funding; NFT stake registration (NFTs stay in wallet)', kind: 'stake' },
  { from: 'user', to: 'dao.waxdao', label: 'DAO creation / proposals / votes (actions, not a fixed token split)', kind: 'neutral' },
  { from: 'user', to: 'cheesefeefee', label: 'Farm / DAO creation · CHEESE or WAX fee', kind: 'source' },
  { from: 'user', to: 'nfthivedrops', label: 'Purchase payment · drop terms', kind: 'source' },
  { from: 'user', to: 'atomicassets', label: 'NFT transfer action · CHEESEAir / wallet', kind: 'neutral' },
];