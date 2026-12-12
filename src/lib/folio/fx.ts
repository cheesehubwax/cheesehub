// Fetches the shared daily FX file written by scripts/token-price-history/fx.ts.
import { tokenPriceDataUrl } from '../tokenPriceData';

export type FxHistory = Record<string, Record<string, number>>;

export async function fetchFxHistory(signal?: AbortSignal): Promise<FxHistory | null> {
  const bucket = Math.floor(Date.now() / 3_600_000);
  try {
    const res = await fetch(`${tokenPriceDataUrl()}/fx-usd-history.json?t=${bucket}`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { currencies?: FxHistory };
    return data?.currencies && Object.keys(data.currencies).length ? data.currencies : null;
  } catch {
    return null;
  }
}

/** Live USD price of one BTC or ETH, or null when no source answers. */
export async function fetchLiveCryptoUsd(code: string, signal?: AbortSignal): Promise<number | null> {
  for (const host of ['https://data-api.binance.vision', 'https://api.binance.com']) {
    try {
      const res = await fetch(`${host}/api/v3/ticker/price?symbol=${code}USDT`, { signal });
      if (!res.ok) continue;
      const px = parseFloat(((await res.json()) as { price?: string }).price ?? '');
      if (px > 0) return px;
    } catch { /* next host */ }
  }
  return null;
}
