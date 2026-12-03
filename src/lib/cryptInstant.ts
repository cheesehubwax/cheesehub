/**
 * CHEESECrypt Instant Messaging: a browser-held signing key on a custom `cheesecrypt` permission that is
 * linked (eosio::linkauth) to crypt.cheese::sendfree only. That permission cannot move tokens, buy or sell
 * anything, or call any other contract, so sponsored text messages can be signed without a wallet popup.
 *
 * Setup and removal are normal Anchor transactions. When the account is short of RAM for the permission,
 * setup prepends a small CHEESE → ram.chz RAM purchase for the same account (Option A), or the user can
 * top up on CHEESERam first (Option C).
 */
import { PrivateKey, PublicKey, Session, type ChainDefinition } from '@wharfkit/session';
import { WalletPluginPrivateKey } from '@wharfkit/wallet-plugin-privatekey';
import { cryptChainPost } from './cryptChainRead';
import { CRYPT_ROUTER_ACCOUNT } from './cheeseCrypt';
import { CHEESE_RAM_CONTRACT, CHEESE_TOKEN_CONTRACT, estimateCheeseForTargetBytes, resolveQuoteRate, type CheeseRamConfig } from './cheeseRam';
import { WAX_CHAIN_ID } from './wharfKit';
import { walletRpcFetch } from './walletRpcFetch';
import { cryptStorage } from './cryptStorage';

export const INSTANT_PERMISSION = 'cheesecrypt';
export const INSTANT_ACTION = 'sendfree';
/** A new permission + link costs a few hundred bytes; below this much free RAM, setup buys more first. */
export const INSTANT_MIN_FREE_RAM = 1500;
/** Bytes bought through ram.chz when the account is short. */
export const INSTANT_RAM_TOP_UP_BYTES = 2048;

export interface InstantKey { account: string; publicKey: string; privateKey: string; createdAt: number }
export interface InstantStatus {
  /** Free RAM bytes (quota − usage); null when the account has no RAM limit reading. */
  freeRam: number | null;
  /** On-chain keys of the `cheesecrypt` permission (empty when it does not exist). */
  keys: string[];
  exists: boolean;
  linked: boolean;
  /** Parent of the permission when it exists. */
  parent: string | null;
  /** Keys on the account's owner/active permissions; a pasted Instant key must never be one of these. */
  mainKeys?: string[];
  /** Threshold of the `cheesecrypt` permission (null when unknown/absent). */
  threshold?: number | null;
}

const storeKey = (account: string) => `cheesecrypt-instant:${account}`;
const activityKey = (account: string) => `cheesecrypt-instant-active:${account}`;

/** Default: after this long with no typing, clicking, touching or scrolling, the browser key is dropped. */
export const INSTANT_IDLE_LIMIT_MS = 4 * 60 * 60 * 1000;
/** Device-selectable idle limits (4h default, at most 72h). The key still lives only in tab sessionStorage. */
export const INSTANT_IDLE_CHOICES = [4, 12, 24, 72].map(h => h * 60 * 60 * 1000);
const idleLimitKey = 'cheesecrypt-instant-idle-limit';

/** The chosen idle limit; anything missing or not an allowed choice falls back to 4 hours. */
export function getInstantIdleLimit(): number {
  const v = Number(cryptStorage.getItem(idleLimitKey));
  return INSTANT_IDLE_CHOICES.includes(v) ? v : INSTANT_IDLE_LIMIT_MS;
}
export function setInstantIdleLimit(ms: number) {
  if (!INSTANT_IDLE_CHOICES.includes(ms)) throw new Error('Unsupported idle limit');
  cryptStorage.setItem(idleLimitKey, String(ms));
}

/** True when the last activity is older than the idle limit (unknown activity counts as expired). */
export const instantIdleExpired = (lastActive: number | null, now: number, limit = getInstantIdleLimit()) =>
  lastActive == null || !Number.isFinite(lastActive) || now - lastActive >= limit;

const ss = () => { try { return window.sessionStorage; } catch { return null; } };
// A failed removal must still disable this tab's signer, even if stale bytes remain in storage.
const disabledAccounts = new Set<string>();

/** Removes keys left by older versions that kept the key in long-lived localStorage. */
export function purgeLegacyInstantKey(account: string) {
  cryptStorage.removeItem(storeKey(account));
}

export function markInstantActive(account: string, now = Date.now()) {
  try {
    const store = ss();
    if (!store) { forgetInstantKey(account); return false; }
    store.setItem(activityKey(account), String(now));
    return true;
  } catch { forgetInstantKey(account); return false; }
}

/**
 * The key lives only in this tab's sessionStorage (gone when the tab closes, unreadable from other tabs)
 * and is dropped once the tab has been idle past INSTANT_IDLE_LIMIT_MS.
 */
export function loadInstantKey(account: string, now = Date.now()): InstantKey | null {
  purgeLegacyInstantKey(account);
  if (disabledAccounts.has(account)) return null;
  const store = ss();
  if (!store) return null;
  try {
    const raw = JSON.parse(store.getItem(storeKey(account)) || 'null');
    if (!raw || raw.account !== account || typeof raw.privateKey !== 'string') return null;
    const last = Number(store.getItem(activityKey(account)));
    if (instantIdleExpired(store.getItem(activityKey(account)) == null ? null : last, now)) { forgetInstantKey(account); return null; }
    const pk = PrivateKey.from(raw.privateKey);
    const publicKey = pk.toPublic().toString();
    return { account, privateKey: pk.toString(), publicKey, createdAt: Number(raw.createdAt) || 0 };
  } catch { return null; }
}
export const saveInstantKey = (k: InstantKey) => {
  purgeLegacyInstantKey(k.account);
  const store = ss();
  try {
    if (!store) throw new Error('Tab storage unavailable');
    store.setItem(storeKey(k.account), JSON.stringify(k));
    store.setItem(activityKey(k.account), String(Date.now()));
    disabledAccounts.delete(k.account);
  } catch {
    forgetInstantKey(k.account);
    throw new Error('Instant Messaging could not be saved in this tab. Allow site storage and try again.');
  }
};
export const forgetInstantKey = (account: string) => {
  disabledAccounts.add(account);
  purgeLegacyInstantKey(account);
  try { ss()?.removeItem(storeKey(account)); } catch { /* disabled in this tab */ }
  try { ss()?.removeItem(activityKey(account)); } catch { /* disabled in this tab */ }
};

export function generateInstantKey(account: string): InstantKey {
  const pk = PrivateKey.generate('K1');
  return { account, privateKey: pk.toString(), publicKey: pk.toPublic().toString(), createdAt: Date.now() };
}

const sameKey = (a: string, b: string) => { try { return PublicKey.from(a).equals(PublicKey.from(b)); } catch { return false; } };

/**
 * Reuses an existing restricted key instead of rotating it on chain. Accepted only when it derives to the
 * sole key of a threshold-1 `cheesecrypt` permission linked to sendfree, and is not an owner/active key.
 */
export function importInstantKey(account: string, privateKeyText: string, status: InstantStatus | null): InstantKey {
  let pk: PrivateKey;
  try { pk = PrivateKey.from(privateKeyText.trim()); } catch { throw new Error('That is not a valid private key.'); }
  const publicKey = pk.toPublic().toString();
  if ((status?.mainKeys ?? []).some(k => sameKey(k, publicKey)))
    throw new Error('That is your owner/active key. Never paste it here; use only the Instant Messaging key.');
  if (!status?.exists || !status.linked || status.threshold !== 1 || status.keys.length !== 1)
    throw new Error('Your account has no usable Instant Messaging permission to reuse.');
  if (!sameKey(status.keys[0], publicKey)) throw new Error("This key doesn't match your account's current Instant Messaging key.");
  return { account, privateKey: pk.toString(), publicKey, createdAt: Date.now() };
}

type RawPerm = { perm_name?: string; parent?: string; required_auth?: { threshold?: number; keys?: { key?: string; weight?: number }[]; accounts?: unknown[]; waits?: unknown[] }; linked_actions?: { account?: string; action?: string }[] };

/** Reads the account's permission and RAM state from a raw get_account response. */
export function parseInstantStatus(acct: unknown): InstantStatus {
  const a = (acct ?? {}) as { ram_quota?: number; ram_usage?: number; permissions?: RawPerm[] };
  const quota = Number(a.ram_quota), usage = Number(a.ram_usage);
  const freeRam = Number.isFinite(quota) && quota >= 0 && Number.isFinite(usage) ? Math.max(0, quota - usage) : null;
  const perm = (a.permissions ?? []).find(p => p?.perm_name === INSTANT_PERMISSION);
  const keys = (perm?.required_auth?.keys ?? []).map(k => String(k?.key ?? '')).filter(Boolean);
  const linked = (a.permissions ?? []).some(p => p?.perm_name === INSTANT_PERMISSION
    && (p.linked_actions ?? []).some(l => l?.account === CRYPT_ROUTER_ACCOUNT && l?.action === INSTANT_ACTION));
  const mainKeys = (a.permissions ?? []).filter(p => p?.perm_name === 'owner' || p?.perm_name === 'active')
    .flatMap(p => (p.required_auth?.keys ?? []).map(k => String(k?.key ?? '')).filter(Boolean));
  return { freeRam, keys, exists: !!perm, linked, parent: perm?.parent ?? null, mainKeys, threshold: perm ? Number(perm.required_auth?.threshold) : null };
}

export async function fetchInstantStatus(account: string): Promise<InstantStatus> {
  return parseInstantStatus(await cryptChainPost('/v1/chain/get_account', { account_name: account }));
}

/**
 * True only when this browser's key is the sole signer of a `cheesecrypt` permission (threshold 1) that is
 * linked to crypt.cheese::sendfree — i.e. the browser key can sign free messages and nothing else.
 */
export function instantReady(status: InstantStatus | null, key: InstantKey | null): boolean {
  if (!status || !key || !status.exists || !status.linked || status.keys.length !== 1) return false;
  return sameKey(status.keys[0], key.publicKey);
}

export const needsRam = (status: InstantStatus | null) => !status?.exists && status?.freeRam != null && status.freeRam < INSTANT_MIN_FREE_RAM;

/**
 * CHEESE to send ram.chz for INSTANT_RAM_TOP_UP_BYTES (+20% margin), clamped to the contract's min/max.
 * Uses the contract's stored reference rate so the quote never depends on a live price read. Null when
 * ram.chz is off or its config/price is unavailable.
 */
export function ramTopUpQuantity(config: CheeseRamConfig | null, pricePerByte: number | null): string | null {
  if (!config?.enabled || !pricePerByte) return null;
  const rate = resolveQuoteRate(config, null)?.rate ?? null;
  const est = estimateCheeseForTargetBytes(INSTANT_RAM_TOP_UP_BYTES, config, pricePerByte, rate);
  if (!est) return null;
  let units = Math.ceil(est.cheese * 1.2 * 10000);
  units = Math.max(units, Math.round(config.minCheese * 10000));
  if (config.maxCheese > 0 && units > Math.round(config.maxCheese * 10000)) return null;
  return `${Math.floor(units / 10000)}.${String(units % 10000).padStart(4, '0')} CHEESE`;
}

type Auth = { actor: string; permission: string };

/**
 * One Anchor transaction: optional ram.chz top-up for the same account, then updateauth (add or rotate the
 * key, parented to active) and linkauth to sendfree when not already linked.
 */
export function buildEnableActions(account: string, auth: Auth[], publicKey: string, opts: { linked: boolean; ramQuantity?: string | null }) {
  const actions: Record<string, unknown>[] = [];
  if (opts.ramQuantity) actions.push({ account: CHEESE_TOKEN_CONTRACT, name: 'transfer', authorization: auth,
    data: { from: account, to: CHEESE_RAM_CONTRACT, quantity: opts.ramQuantity, memo: '' } });
  actions.push({ account: 'eosio', name: 'updateauth', authorization: auth, data: {
    account, permission: INSTANT_PERMISSION, parent: 'active',
    auth: { threshold: 1, keys: [{ key: publicKey, weight: 1 }], accounts: [], waits: [] } } });
  if (!opts.linked) actions.push({ account: 'eosio', name: 'linkauth', authorization: auth,
    data: { account, code: CRYPT_ROUTER_ACCOUNT, type: INSTANT_ACTION, requirement: INSTANT_PERMISSION } });
  return actions;
}

/** Removes the link (if any) and deletes the permission; RAM it used is released back to the account. */
export function buildRevokeActions(account: string, auth: Auth[], status: InstantStatus) {
  const actions: Record<string, unknown>[] = [];
  if (status.linked) actions.push({ account: 'eosio', name: 'unlinkauth', authorization: auth,
    data: { account, code: CRYPT_ROUTER_ACCOUNT, type: INSTANT_ACTION } });
  if (status.exists) actions.push({ account: 'eosio', name: 'deleteauth', authorization: auth, data: { account, permission: INSTANT_PERMISSION } });
  return actions;
}

type Act = { account?: string; name?: string; data?: Record<string, unknown> };
/** Only a single crypt.cheese::sendfree from this account may ever be signed with the browser key. */
export function isInstantEligible(actions: unknown[], account: string): boolean {
  if (actions.length !== 1) return false;
  const a = actions[0] as Act;
  return a?.account === CRYPT_ROUTER_ACCOUNT && a.name === INSTANT_ACTION && a.data?.sender === account;
}

/** Signs and broadcasts one sendfree with the browser key (no Greymass Fuel: Crypt never preflights through third-party co-signers; the account's own CPU pays). */
export async function sendInstant(chain: ChainDefinition, key: InstantKey, actions: unknown[]): Promise<string | null> {
  if (!isInstantEligible(actions, key.account)) throw new Error('Only free messages can be sent instantly.');
  const session = new Session(
    { chain, actor: key.account, permission: INSTANT_PERMISSION, walletPlugin: new WalletPluginPrivateKey(key.privateKey) },
    { fetch: walletRpcFetch },
  );
  const auth = [{ actor: key.account, permission: INSTANT_PERMISSION }];
  const signed = (actions as Act[]).map(a => ({ account: String(a.account), name: String(a.name), data: a.data ?? {}, authorization: auth }));
  const result = await session.transact({ actions: signed }, { transactPlugins: [] });
  return result.resolved?.transaction.id?.toString() || null;
}

/** Chain rejections meaning the account ran out of CPU or NET (Fuel did not cover the message). */
export const isResourceShortage = (message: string | undefined) =>
  !!message && /(billed cpu|cpu usage|tx_cpu_usage_exceeded|deadline exceeded|insufficient cpu|net usage|tx_net_usage_exceeded|ram_usage_exceeded|leeway_deadline|exceeded failure limit|failure limit for account)/i.test(message);

/** Shown when a Crypt send runs out of CPU/NET; Fuel is off on /crypt so the account pays its own resources. */
export const RESOURCE_SHORTAGE_MESSAGE = 'Your account ran out of CPU or NET for this message. Greymass Fuel is turned off on CHEESECrypt for privacy, so your account pays for its own resources. Rent CPU with CHEESE on CHEESEUp or stake more WAX to CPU/NET, wait a minute, then press Send again.';

/** Generic node/network failures with no chain reason (502/503/504, timeouts, Tor hiccups); the transaction may or may not have landed. */
export const isTransientNodeError = (message: string | undefined) =>
  !!message && /(unknown api error|bad gateway|service unavailable|gateway time-?out|\b50[234]\b|timed? ?out|timeout|failed to fetch|network ?error|networkerror|load failed|econnreset|socket hang up|aborted)/i.test(message);

/** Shown for transient node failures; never claims the send failed, because the broadcast may have reached the chain. */
export const TRANSIENT_NODE_MESSAGE = 'The WAX node timed out or was temporarily unreachable. If the message does not appear in the chat within a minute, press Send again.';

/** Chain rejections meaning the browser key no longer matches the account's permission (revoked elsewhere). */
export const isInstantAuthFailure = (message: string | undefined) =>
  !!message && /(missing (required )?auth|irrelevant (signature|authority)|unsatisfied_authorization|does not have signatures|permission .* not found|unknown key)/i.test(message);
