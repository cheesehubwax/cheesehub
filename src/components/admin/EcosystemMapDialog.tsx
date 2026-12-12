import { useId, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FLOW_LEGEND, protocolNodes, protocolRoutes, partnerNodes, partnerRoutes, type MapNode } from './ecosystemMapData';
import { cn } from '@/lib/utils';

function curve(from: MapNode, to: MapNode, offset: number) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const ux = dx / distance, uy = dy / distance;
  const sx = from.x + ux * 74, sy = from.y + uy * 74;
  const ex = to.x - ux * 80, ey = to.y - uy * 80;
  return `M ${sx} ${sy} Q ${(sx + ex) / 2 - uy * offset} ${(sy + ey) / 2 + ux * offset} ${ex} ${ey}`;
}

export function EcosystemMapDialog() {
  const [view, setView] = useState('protocol');
  const [selected, setSelected] = useState('all');
  const markerId = useId().replace(/:/g, '');
  const nodes = view === 'protocol' ? protocolNodes : partnerNodes;
  const routes = view === 'protocol' ? protocolRoutes : partnerRoutes;
  const visibleRoutes = selected === 'all' ? routes : routes.filter(r => r.from === selected || r.to === selected);
  const connected = new Set(visibleRoutes.flatMap(r => [r.from, r.to]));
  const selectedNode = nodes.find(n => n.id === selected);

  return (
    <Dialog onOpenChange={open => { if (!open) { setSelected('all'); setView('protocol'); } }}>
      <DialogTrigger asChild><Button variant="outline" size="sm" className="text-cheese">🗺️ MAP</Button></DialogTrigger>
      <DialogContent className="w-[calc(100%-1rem)] max-w-6xl max-h-[94dvh] overflow-hidden p-4 sm:p-6 flex flex-col gap-3">
        <DialogHeader className="pr-7 shrink-0">
          <DialogTitle className="text-cheese">CHEESE Ecosystem Map</DialogTitle>
          <DialogDescription>Contract routes from the ecosystem guide · current allocations, not live balances.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          <Tabs value={view} onValueChange={value => { setView(value); setSelected('all'); }}>
            <TabsList><TabsTrigger value="protocol">Protocol</TabsTrigger><TabsTrigger value="partners">Partners & tokens</TabsTrigger></TabsList>
          </Tabs>
          <Select value={selected} onValueChange={setSelected}>
            <SelectTrigger aria-label="Contract routes" className="w-full sm:w-56"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All routes</SelectItem>{nodes.map(n => <SelectItem key={n.id} value={n.id}>{n.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="overflow-y-auto min-h-0 space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
            {FLOW_LEGEND.map(([kind, label]) => <span key={kind} className={`ecosystem-flow-${kind} flex items-center gap-1.5`}><span className="h-2 w-2 rounded-full bg-current" />{label}</span>)}
            <span className="text-muted-foreground">Dashed → via a swap / NFT delivery contract</span>
          </div>
          <div className="overflow-x-auto rounded-md border bg-card">
            <svg viewBox="0 0 1110 710" className="block w-full min-w-[760px]" aria-label="Ecosystem contract flow map">
              <defs>{[...FLOW_LEGEND.map(([kind]) => kind), 'neutral'].map(kind => <marker key={kind} id={`${markerId}-${kind}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" className={`ecosystem-flow-${kind}`} fill="currentColor" /></marker>)}</defs>
              {visibleRoutes.map((route, i) => {
                const from = nodes.find(n => n.id === route.from), to = nodes.find(n => n.id === route.to);
                if (!from || !to) return null;
                const siblings = visibleRoutes.filter(r => r.from === route.from && r.to === route.to);
                const offset = 28 + siblings.indexOf(route) * 26;
                return <path key={`${route.from}-${route.to}-${i}`} d={curve(from, to, offset)} fill="none" stroke="currentColor" strokeWidth={selected === 'all' ? 1.7 : 2.5} strokeOpacity={selected === 'all' ? 0.4 : 0.9} strokeDasharray={route.via ? '7 5' : undefined} markerEnd={`url(#${markerId}-${route.kind})`} className={`ecosystem-flow-${route.kind}`}><title>{route.from} → {route.to}: {route.label}{route.via ? ` (via ${route.via})` : ''}</title></path>;
              })}
              {nodes.map(node => <g key={node.id} role="button" tabIndex={0} aria-label={`Show ${node.name} routes`} aria-pressed={selected === node.id} onClick={() => setSelected(selected === node.id ? 'all' : node.id)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(selected === node.id ? 'all' : node.id); } }} className={cn('ecosystem-map-node cursor-pointer', `ecosystem-flow-${node.kind}`, selected !== 'all' && !connected.has(node.id) && 'opacity-30')}>
                <circle cx={node.x} cy={node.y} r="73" className="fill-card" stroke="currentColor" strokeWidth={selected === node.id ? 4 : 1.5} />
                <text x={node.x} y={node.y - 3} textAnchor="middle" fill="currentColor" className="font-mono text-[12px] font-semibold">{node.name}</text>
                <text x={node.x} y={node.y + 19} textAnchor="middle" className="fill-muted-foreground text-[10px]">{node.caption}</text>
              </g>)}
            </svg>
          </div>
          <div className="border-t pt-3">
            <h3 className="text-sm font-semibold mb-2">{selectedNode ? `${selectedNode.name} · incoming & outgoing` : 'All contract routes'}</h3>
            <ul className="divide-y divide-border text-xs">
              {visibleRoutes.map((route, i) => <li key={i} className="py-2 flex flex-col sm:flex-row gap-1 sm:gap-3"><span className={`ecosystem-flow-${route.kind} font-mono shrink-0 sm:w-64`}>{route.from} → {route.to}</span><span className="text-muted-foreground">{route.label}{route.via && <span className="font-medium"> · via {route.via}</span>}</span></li>)}
            </ul>
            {selected === 'nft.hive' && <p className="text-xs text-muted-foreground">NFTHive ecosystem account. The guide does not specify a separate nft.hive allocation.</p>}
          </div>
          <p className="text-xs text-muted-foreground">Percentages apply to the named payment or proceeds, not total holdings. Free CHEESECrypt messages use the sponsor budget; tips transfer directly between users. Read-only apps have no dedicated contract or fee route.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}