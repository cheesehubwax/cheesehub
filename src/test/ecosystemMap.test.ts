import { describe, expect, it } from 'vitest';
import { partnerNodes, partnerRoutes, protocolNodes, protocolRoutes, selectMapRoutes } from '@/components/admin/ecosystemMapData';

describe('ecosystem map route integrity', () => {
  it('excludes returns to users, recipients and the sponsor from both maps', () => {
    const routes = [...protocolRoutes, ...partnerRoutes];
    expect(routes.filter(route => ['user', 'recipient', 'sponsor'].includes(route.to))).toEqual([]);
    expect(protocolRoutes.some(route => route.from === 'sponsor' && route.to === 'crypt.cheese')).toBe(true);
  });

  it('keeps protocol distributions to nulled assets and liquidity', () => {
    for (const account of ['swap.alcor', 'ram.chz', 'crypt.cheese', 'cheesefeefee']) {
      expect(protocolRoutes.some(route => route.from === account && route.to === 'eosio.null')).toBe(true);
      expect(protocolRoutes.some(route => route.from === account && route.to === 'xcheeseliqst')).toBe(true);
    }
  });

  it('routes banner and burner buybacks through Alcor instead of direct destination shortcuts', () => {
    for (const source of ['cheesebannad', 'cheeseburner']) {
      expect(protocolRoutes.some(r => r.from === source && r.to === 'swap.alcor')).toBe(true);
      expect(protocolRoutes.filter(r => r.from === source && ['eosio.null', 'xcheeseliqst'].includes(r.to))).toEqual([]);
    }
    expect(protocolRoutes.filter(r => r.from === 'swap.alcor').map(r => r.to)).toEqual(['eosio.null', 'xcheeseliqst']);
  });

  for (const [source, nulled, liquidity] of [
    ['cheesebannad', '66% of bought CHEESE', '34% of bought CHEESE'],
    ['cheeseburner', '85% of bought CHEESE', '15% of bought CHEESE'],
  ]) {
    it(`preserves ${source}'s split through the selected swap path`, () => {
      const selected = selectMapRoutes(protocolRoutes, source);
      expect(selected.some(r => r.from === source && r.to === 'swap.alcor')).toBe(true);
      expect(selected.find(r => r.from === 'swap.alcor' && r.to === 'eosio.null')?.allocations).toEqual([{ source, label: nulled }]);
      expect(selected.find(r => r.from === 'swap.alcor' && r.to === 'xcheeseliqst')?.allocations).toEqual([{ source, label: liquidity }]);
    });
  }

  it('keeps all RAM-sale buyback CHEESE nulled and its direct RAM-buy liquidity separate', () => {
    const selected = selectMapRoutes(protocolRoutes, 'ram.chz');
    expect(selected.find(r => r.from === 'swap.alcor')?.allocations).toEqual([
      { source: 'ram.chz', label: '100% of CHEESE bought with the 25% RAM-sale WAX' },
    ]);
    expect(selected.some(r => r.from === 'swap.alcor' && r.to === 'xcheeseliqst')).toBe(false);
    expect(selected.some(r => r.from === 'ram.chz' && r.to === 'xcheeseliqst')).toBe(true);
  });

  for (const [name, nodes, routes] of [
    ['protocol', protocolNodes, protocolRoutes],
    ['partners', partnerNodes, partnerRoutes],
  ] as const) {
    it(`${name}: every route connects distinct known accounts`, () => {
      const ids = new Set(nodes.map(node => node.id));
      expect(ids.size).toBe(nodes.length);
      expect(routes.length).toBeGreaterThan(0);
      for (const node of nodes) {
        expect(routes.some(route => route.from === node.id || route.to === node.id)).toBe(true);
      }
      for (const route of routes) {
        expect(ids.has(route.from)).toBe(true);
        expect(ids.has(route.to)).toBe(true);
        expect(route.from).not.toBe(route.to);
        for (const allocation of route.allocations ?? []) expect(ids.has(allocation.source)).toBe(true);
      }
    });
  }
});