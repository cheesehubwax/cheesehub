import { isDomainBlocked } from '@/lib/bannerBlocklist';

/** Validate locally before any wallet prompt; does not prove IPFS availability. */
export function bannerRentalError(ipfsHash: string, websiteUrl: string): string | null {
  const hash = ipfsHash.trim();
  const url = websiteUrl.trim();
  if (!hash) return 'Enter the banner image IPFS hash before paying.';
  if (hash.length > 128 || !/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})(\/[^\s/?#]+)*$/.test(hash) || hash.split('/').some(p => p === '.' || p === '..')) {
    return 'Enter a valid IPFS hash, not a website or gateway URL.';
  }
  if (!url) return 'Enter the banner website URL before paying.';
  try {
    const parsed = new URL(url);
    if (url.length > 256 || !['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
      return 'Enter a valid http:// or https:// website URL.';
    }
  } catch {
    return 'Enter a valid http:// or https:// website URL.';
  }
  if (isDomainBlocked(url)) return 'This domain is not allowed.';
  return null;
}