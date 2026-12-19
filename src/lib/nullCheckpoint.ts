// Loads the monthly "Nulled by contract" checkpoint written by
// scripts/null-breakdown to the null-breakdown-data branch. Never throws: any
// problem means "no checkpoint" and the caller reads full history instead.
import { collectExecutions, validateCheckpoint, type NullCheckpoint } from '@/lib/nullBreakdownCore';
import { readActionsSince, cursorFetchWithin } from './hyperionCursor';
import { DEFAULT_HYPERION_ENDPOINTS } from './hyperionHistory';
import { resolveEndpoints } from './endpointHealth';

const DEFAULT_OWNER = 'cheesehubwax';
const DEFAULT_REPO = 'cheesehub';
const DATA_BRANCH = 'null-breakdown-data';
const TIMEOUT_MS = 8000;

/** GitHub Pages serves from <owner>.github.io, so the owner is derivable at runtime. */
function checkpointUrl(): string {
  const override = import.meta.env.VITE_NULL_BREAKDOWN_BASE as string | undefined;
  if (override) return `${override.replace(/\/$/, '')}/checkpoint.json`;
  let owner = DEFAULT_OWNER;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host.endsWith('.github.io')) owner = host.replace('.github.io', '');
  }
  return `https://raw.githubusercontent.com/${owner}/${DEFAULT_REPO}/${DATA_BRANCH}/data/checkpoint.json`;
}

// A checkpoint changes once a month, so a good one is kept for the page session.
let settled: NullCheckpoint | null = null;

export async function loadNullCheckpoint(): Promise<NullCheckpoint | null> {
  if (settled) return settled;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(checkpointUrl(), { signal: controller.signal });
    if (!response.ok) return null;
    const raw = await response.json();
    let checkpoint = validateCheckpoint(raw);
    // The first xCHEESE nulls postdate the current snapshot. Verify that on
    // two complete history reads before extending a legacy snapshot with zero;
    // never assume a missing row means zero or force all other rows to rescan.
    if (!checkpoint && raw?.contracts && !Object.prototype.hasOwnProperty.call(raw.contracts, 'xcheeseliqst')) {
      const cutoff = Date.parse(raw.cutoff);
      if (Number.isFinite(cutoff) && cutoff <= Date.now()) {
        const hosts = await resolveEndpoints('hyperion-v2', DEFAULT_HYPERION_ENDPOINTS);
        const reads = await readActionsSince({
          hosts,
          query: 'act.account=cheeseburger&act.name=transfer&transfer.from=xcheeseliqst&transfer.to=eosio.null',
          fromMs: 0, toMs: cutoff, timeoutMs: 20000, concurrency: 3,
          fetchPage: cursorFetchWithin(6000),
        });
        const complete = reads.filter((read) => read.complete);
        if (new Set(complete.map((read) => read.host)).size >= 2 &&
            reads.every((read) => collectExecutions(read.actions).size === 0)) {
          checkpoint = validateCheckpoint({
            ...raw,
            contracts: { ...raw.contracts, xcheeseliqst: { total: 0, firstSeen: null } },
          });
        }
      }
    }
    if (checkpoint) settled = checkpoint;
    return checkpoint;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Test hook. */
export function resetNullCheckpointCache(): void {
  settled = null;
}
