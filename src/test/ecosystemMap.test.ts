import { describe, expect, it } from 'vitest';
import { partnerNodes, partnerRoutes, protocolNodes, protocolRoutes } from '@/components/admin/ecosystemMapData';

describe('ecosystem map route integrity', () => {
  for (const [name, nodes, routes] of [
    ['protocol', protocolNodes, protocolRoutes],
    ['partners', partnerNodes, partnerRoutes],
  ] as const) {
    it(`${name}: every route connects distinct known accounts`, () => {
      const ids = new Set(nodes.map(node => node.id));
      expect(ids.size).toBe(nodes.length);
      expect(routes.length).toBeGreaterThan(0);
      for (const route of routes) {
        expect(ids.has(route.from)).toBe(true);
        expect(ids.has(route.to)).toBe(true);
        expect(route.from).not.toBe(route.to);
        if (route.via) expect(ids.has(route.via)).toBe(true);
      }
    });
  }
});