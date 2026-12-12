import { describe, expect, it } from 'vitest';
import { partnerNodes, partnerRoutes, protocolNodes, protocolRoutes } from '@/components/admin/ecosystemMapData';

describe('ecosystem map route integrity', () => {
  it('excludes returns to users, recipients and the sponsor from both maps', () => {
    const routes = [...protocolRoutes, ...partnerRoutes];
    expect(routes.filter(route => ['user', 'recipient', 'sponsor'].includes(route.to))).toEqual([]);
    expect(protocolRoutes.some(route => route.from === 'sponsor' && route.to === 'crypt.cheese')).toBe(true);
  });

  it('keeps protocol distributions to nulled assets and liquidity', () => {
    for (const account of ['cheesebannad', 'cheeseburner', 'ram.chz', 'crypt.cheese', 'cheesefeefee']) {
      expect(protocolRoutes.some(route => route.from === account && route.to === 'eosio.null')).toBe(true);
      expect(protocolRoutes.some(route => route.from === account && route.to === 'xcheeseliqst')).toBe(true);
    }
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
        if (route.via) expect(ids.has(route.via)).toBe(true);
      }
    });
  }
});