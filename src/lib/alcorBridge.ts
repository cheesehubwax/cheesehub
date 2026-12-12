/**
 * Alcor bridge (third-party, non-custodial for CHEESEHub): read-only API
 * helpers and pure parsing. CHEESEHub never signs, holds or routes funds here.
 * Docs: https://docs.alcor.exchange/api/bridge
 */
export const ALCOR_BRIDGE_API = 'https://telos.alcor.exchange/api/bridge/v1';
export const ALCOR_WIDGET_ORIGIN = 'https://alcor.exchange';

export const CHAIN_NAMES: Record<string, string> = {
  mainnet: 'Ethereum', bsc: 'BNB Smart Chain', polygon: 'Polygon', base: 'Base', telos: 'Telos',
  wax: 'WAX', xpr: 'XPR Network', vaulta: 'Vaulta', sui: 'Sui', near: 'NEAR', ton: 'TON',
  solana: 'Solana', tron: 'Tron',
};
export const chainName = (id: string) => CHAIN_NAMES[id] ?? id;

export interface BridgeRoute {
  symbol: string; precision: number; from: string; to: string;
  via: string | null; open: boolean; min: string; max: string;
}

/**
 * Networks Alcor hands out a personal deposit address on, one network per request.
 * NEAR is left out: Alcor gives new NEAR addresses only on its own site (captcha).
 */
export const DEPOSIT_NETWORKS = ['mainnet', 'bsc', 'polygon', 'base', 'solana', 'ton', 'sui'] as const;
export type DepositNetwork = (typeof DEPOSIT_NETWORKS)[number];
export const isDepositNetwork = (v: unknown): v is DepositNetwork =>
  typeof v === 'string' && (DEPOSIT_NETWORKS as readonly string[]).includes(v);

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Address shape per network, so an answer for the wrong network is never shown. */
const ADDRESS_SHAPE: Record<DepositNetwork, RegExp> = {
  mainnet: EVM_ADDRESS, bsc: EVM_ADDRESS, polygon: EVM_ADDRESS, base: EVM_ADDRESS,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  ton: /^[A-Za-z0-9_-]{48}$/,
  sui: /^0x[0-9a-fA-F]{64}$/,
};

/** `least` is the minimum to show (forwarded now, gas included); `max` is null when unlimited. */
export interface DepositToken { symbol: string; decimals: number; min: string; least: string | null; max: string | null }
export interface DepositAddress { network: DepositNetwork; name: string; address: string; tokens: DepositToken[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isRaw = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v);

/**
 * Checks Alcor's answer against the request before anything is shown: same WAX
 * account, same network, an address of that network's shape and well-formed
 * token limits. Throws rather than show an address that may not pay this account.
 */
export function parseDepositAddress(raw: unknown, account: string, network: DepositNetwork): DepositAddress {
  const bad = () => new Error('Unexpected deposit address answer');
  if (!isObj(raw) || !isObj(raw.destination) || !isObj(raw.deposit)) throw bad();
  const { destination, deposit } = raw;
  if (destination.chain !== 'wax' || destination.to !== account || deposit.id !== network) throw bad();
  const address = deposit.address;
  if (typeof address !== 'string' || !ADDRESS_SHAPE[network].test(address)) throw bad();
  if (!Array.isArray(deposit.tokens) || deposit.tokens.length === 0) throw bad();
  const tokens = deposit.tokens.map((t): DepositToken => {
    if (!isObj(t) || typeof t.symbol !== 'string' || !/^[A-Z0-9]{1,12}$/.test(t.symbol)) throw bad();
    const decimals = t.decimals;
    if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw bad();
    if (!isRaw(t.min)) throw bad();
    if (t.least != null && !isRaw(t.least)) throw bad();
    if (t.max != null && !isRaw(t.max)) throw bad();
    return { symbol: t.symbol, decimals, min: t.min, least: (t.least as string | undefined) ?? null, max: (t.max as string | undefined) ?? null };
  });
  const name = typeof deposit.name === 'string' && deposit.name.length <= 40 ? deposit.name : chainName(network);
  return { network, name, address, tokens };
}

export interface BridgeHop {
  key: string;
  status: string;
  progress?: { stage?: string; percent?: number | null; etaSeconds?: number | null };
  from?: { chain?: string; address?: string };
  to?: { chain?: string; recipient?: string };
  deposit?: { symbol?: string; amount?: string; precision?: number; src_tx?: string };
}

/** Exact integer → decimal string (no float rounding). Returns null on bad input. */
export function formatRawUnits(raw: string, decimals: number): string | null {
  if (!/^\d+$/.test(raw) || !Number.isInteger(decimals) || decimals < 0) return null;
  if (decimals === 0) return raw.replace(/^0+(?=\d)/, '');
  const s = raw.padStart(decimals + 1, '0');
  const int = s.slice(0, -decimals).replace(/^0+(?=\d)/, '');
  const frac = s.slice(-decimals).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/** Routes that touch WAX, split into arriving and leaving, sorted stably. */
export function waxRoutes(routes: BridgeRoute[]) {
  const sort = (a: BridgeRoute, b: BridgeRoute) =>
    a.symbol.localeCompare(b.symbol) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to);
  return {
    into: routes.filter((r) => r.to === 'wax' && r.from !== 'wax').sort(sort),
    outOf: routes.filter((r) => r.from === 'wax' && r.to !== 'wax').sort(sort),
  };
}

export const IN_FLIGHT = new Set(['arriving', 'sending', 'returning']);
export const isInFlight = (h: BridgeHop) => IN_FLIGHT.has(h.status);

/** Progress percent clamped 0–100; unknown stays null (never guessed). */
export function hopPercent(h: BridgeHop): number | null {
  const p = h.progress?.percent;
  if (typeof p === 'number' && Number.isFinite(p)) return Math.max(0, Math.min(100, p));
  if (h.status === 'delivered' || h.status === 'returned') return 100;
  return null;
}

export const STATUS_LABEL: Record<string, string> = {
  arriving: 'On its way to Telos', sending: 'On its way to destination', delivered: 'Delivered',
  bounced: 'Refused, sent back', returning: 'Coming back to sender', returned: 'Back with sender',
};

const isWaxAccount = (a: string) => /^[a-z1-5.]{1,12}$/.test(a);

/** Widget iframe URL. No partner tag (no referral revenue). */
export function widgetUrl(opts: { recipient?: string | null; to?: string }) {
  const u = new URL('/embed/bridge', ALCOR_WIDGET_ORIGIN);
  u.searchParams.set('to', opts.to ?? 'wax');
  if (opts.recipient && isWaxAccount(opts.recipient)) u.searchParams.set('recipient', opts.recipient);
  u.searchParams.set('mode', 'inline');
  return u.toString();
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) {
      // Alcor's own reason (no such account, rate limit…) is worth showing; it is rendered as plain text.
      const reason = await res.json().then((b) => (isObj(b) && typeof b.error === 'string' ? b.error.slice(0, 200) : ''), () => '');
      throw new Error(reason ? `Alcor bridge: ${reason}` : `Alcor bridge answered ${res.status}`);
    }
    return (await res.json()) as T;
  } finally { clearTimeout(t); }
}

export async function fetchRoutes(): Promise<BridgeRoute[]> {
  const d = await getJson<{ routes?: BridgeRoute[] }>(`${ALCOR_BRIDGE_API}/routes`);
  if (!Array.isArray(d.routes)) throw new Error('Unexpected routes answer');
  return d.routes;
}

export async function fetchHops(party: string): Promise<BridgeHop[]> {
  const d = await getJson<{ hops?: BridgeHop[] }>(`${ALCOR_BRIDGE_API}/hops?party=${encodeURIComponent(party)}`);
  if (!Array.isArray(d.hops)) throw new Error('Unexpected transfers answer');
  return d.hops;
}

/**
 * The account's permanent personal address on one network. The same request
 * always answers the same address (new ones are limited: 5 a minute, 20 an hour).
 */
export async function fetchDepositAddress(account: string, network: DepositNetwork): Promise<DepositAddress> {
  if (!isWaxAccount(account)) throw new Error('Invalid WAX account');
  if (!isDepositNetwork(network)) throw new Error('Unsupported network');
  const d = await getJson<unknown>(`${ALCOR_BRIDGE_API}/deposit-addresses`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chain: 'wax', to: account, on: network }),
  });
  return parseDepositAddress(d, account, network);
}
