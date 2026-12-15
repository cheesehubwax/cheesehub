// Loads the monthly "Nulled by contract" checkpoint written by
// scripts/null-breakdown to the null-breakdown-data branch. Never throws: any
// problem means "no checkpoint" and the caller reads full history instead.
import { validateCheckpoint, type NullCheckpoint } from '@/lib/nullBreakdownCore';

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
    const checkpoint = validateCheckpoint(await response.json());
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
