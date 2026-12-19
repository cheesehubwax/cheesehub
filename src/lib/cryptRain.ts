/** Direct room rewards. Commands are case-insensitive; amounts never use floating point. */
export const RAIN_MARK = '\u0007RAIN1:';
export const RAIN_MEMO = 'CHEESECrypt Rain';
export const RAIN_TOKENS = {
  cheese: { contract: 'cheeseburger', symbol: 'CHEESE', precision: 4 },
  hole: { contract: 'hole.cheese', symbol: 'HOLE', precision: 8 },
  xcheese: { contract: 'x.cheese', symbol: 'XCHEESE', precision: 4 },
} as const;
export type RainToken = keyof typeof RAIN_TOKENS;
export interface Rain { token: RainToken; recipients: { account: string; amount: string }[] }
export interface RainRequest { token: RainToken; units: bigint; spots: number }
export const isRainCommand = (s: string) => /^\/rain(?:\s|$)/i.test(s.trim());
const ACCOUNT = /^[a-z1-5.]{1,12}$/;
export function amountUnits(s: string, precision: number): bigint {
  if (!new RegExp(`^\\d+(?:\\.\\d{1,${precision}})?$`).test(s) || s.length > 30) throw new Error(`Use a positive amount with up to ${precision} decimal places.`);
  const [a, b = ''] = s.split('.');
  const n = BigInt(a) * 10n ** BigInt(precision) + BigInt(b.padEnd(precision, '0'));
  if (n <= 0n || n >= 2n ** 62n) throw new Error('The amount is outside the supported token range.');
  return n;
}
export function rainAmount(n: bigint, p: number): string {
  const scale = 10n ** BigInt(p);
  return `${n / scale}.${(n % scale).toString().padStart(p, '0')}`;
}
export function parseRainCommand(s: string): RainRequest {
  const m = /^\/rain\s+(\S+)\s+(?:(cheese|hole|xcheese)\s+)?(\d+)$/i.exec(s.trim());
  if (!m) throw new Error('Use /rain <amount> [cheese|hole|xcheese] <people>, e.g. /rain 50 hole 4.');
  const token = (m[2]?.toLowerCase() ?? 'cheese') as RainToken;
  const spots = Number(m[3]);
  if (!Number.isInteger(spots) || spots < 1 || spots > 20) throw new Error('Choose between 1 and 20 people per rain.');
  const units = amountUnits(m[1], RAIN_TOKENS[token].precision);
  if (units < BigInt(spots)) throw new Error('The amount must cover at least one token base unit per person.');
  return { token, units, spots };
}
export interface RainActivity { from: string; time: number; text: string | null; missing?: number | boolean; collapsed?: unknown; txId?: string }
/** Latest distinct eligible authors, with no age cutoff. Controls/reactions/edits never count as activity. */
export function rainChatters(rows: readonly RainActivity[], sender: string, eligible: ReadonlySet<string>, spots: number): string[] {
  const out: string[] = [];
  for (const m of [...rows].sort((a,b) => b.time - a.time || (b.txId ?? '').localeCompare(a.txId ?? ''))) {
    if (m.from === sender || !eligible.has(m.from) || !ACCOUNT.test(m.from) || ['eosio.null','cheeseburner','crypt.cheese'].includes(m.from)
      || m.missing || m.collapsed || !m.text?.trim() || /^[\u0000-\u0007]/.test(m.text) && !m.text.startsWith(RAIN_MARK) && !m.text.startsWith('\u0007T1:')) continue;
    if (!out.includes(m.from)) out.push(m.from);
    if (out.length === spots) break;
  }
  return out;
}
export function makeRain(request: RainRequest, accounts: string[]): Rain {
  if (!accounts.length || accounts.length > request.spots || new Set(accounts).size !== accounts.length || accounts.some(a => !ACCOUNT.test(a))) throw new Error('No valid rain recipients were found.');
  const n = BigInt(accounts.length), base = request.units / n, extra = request.units % n;
  return { token: request.token, recipients: accounts.map((account,i) => ({ account, amount: rainAmount(base + (BigInt(i) < extra ? 1n : 0n), RAIN_TOKENS[request.token].precision) })) };
}
export function parseRain(text: string | null | undefined): Rain | null {
  if (!text?.startsWith(RAIN_MARK) || text.length > 2000) return null;
  try {
    const r = JSON.parse(text.slice(RAIN_MARK.length));
    if (!Object.prototype.hasOwnProperty.call(RAIN_TOKENS, r.token) || !Array.isArray(r.recipients) || !r.recipients.length || r.recipients.length > 20) return null;
    const seen = new Set<string>();
    for (const x of r.recipients) {
      if (typeof x.account !== 'string' || !ACCOUNT.test(x.account) || seen.has(x.account) || typeof x.amount !== 'string') return null;
      const p = RAIN_TOKENS[r.token as RainToken].precision;
      if (rainAmount(amountUnits(x.amount, p), p) !== x.amount) return null;
      seen.add(x.account);
    }
    const amounts = r.recipients.map((x: { amount: string }) => amountUnits(x.amount, RAIN_TOKENS[r.token as RainToken].precision)) as bigint[];
    if (amounts.some(n => n > amounts[0] + 1n || n < amounts[0] - 1n)) return null;
    return { token: r.token, recipients: r.recipients.map((x: { account: string; amount: string }) => ({ account: x.account, amount: x.amount })) };
  } catch { return null; }
}
export function encodeRain(r: Rain): string {
  const s = RAIN_MARK + JSON.stringify(r);
  if (!parseRain(s)) throw new Error('Invalid rain.');
  return s;
}
export const rainTotal = (r: Rain) => rainAmount(r.recipients.reduce((n,x) => n + amountUnits(x.amount, RAIN_TOKENS[r.token].precision), 0n), RAIN_TOKENS[r.token].precision);
/** History providers can reverse same-block actions; keep each atomic rain's command before its receipt. */
export function orderRainMessages<T extends { from: string; txId: string; text: string | null }>(rows: readonly T[]): T[] {
  const out = [...rows];
  for (const receipt of rows) {
    const rain = parseRain(receipt.text);
    if (!rain) continue;
    const cardIndex = out.indexOf(receipt);
    const commandIndex = out.findIndex((m, i) => {
      if (i <= cardIndex || m.from !== receipt.from || m.txId !== receipt.txId || !isRainCommand(m.text ?? '')) return false;
      try {
        const request = parseRainCommand(m.text!);
        return request.token === rain.token && request.units === amountUnits(rainTotal(rain), RAIN_TOKENS[rain.token].precision)
          && request.spots >= rain.recipients.length;
      } catch { return false; }
    });
    if (commandIndex >= 0) out.splice(cardIndex, 0, out.splice(commandIndex, 1)[0]);
  }
  return out;
}
export function buildRainTransfers(sender: string, rain: Rain, authorization: unknown[]) {
  if (!parseRain(encodeRain(rain)) || rain.recipients.some(r => r.account === sender)) throw new Error('Invalid rain recipients.');
  const t = RAIN_TOKENS[rain.token];
  return rain.recipients.map(r => ({ account: t.contract, name: 'transfer', authorization, data: { from: sender, to: r.account, quantity: `${r.amount} ${t.symbol}`, memo: RAIN_MEMO } }));
}
export function verifyRain(sender: string, rain: Rain, actions: unknown[]): boolean {
  const t = RAIN_TOKENS[rain.token];
  return rain.recipients.every(r => actions.some((raw: any) => {
    const a = raw?.act, d = a?.data;
    const quantity = d?.quantity ?? (d?.amount != null && d?.symbol === t.symbol ? `${Number(d.amount).toFixed(t.precision)} ${t.symbol}` : '');
    return a?.account === t.contract && a.name === 'transfer' && a.authorization?.some((x: any) => x.actor === sender)
      && d?.from === sender && d.to === r.account && d.memo === RAIN_MEMO && quantity === `${r.amount} ${t.symbol}`;
  }));
}
