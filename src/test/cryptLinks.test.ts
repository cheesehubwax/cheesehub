import { describe, expect, it } from 'vitest';
import { externalTarget, findLinks, hasUnverifiedChatLinks, isAllowedChatLink, networkExposure, splitLinks } from '@/lib/cryptLinks';

describe('ecosystem-only chat links', () => {
  it('allows HTTPS Alcor, WAX AtomicHub, WAX and YouTube destinations', () => {
    for (const url of ['https://alcor.exchange/', 'https://explorer.alcor.exchange/wax',
      'https://wax.atomichub.io/explorer/asset/123', 'https://atomichub.io/', 'https://wax.io/',
      'https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ']) {
      expect(isAllowedChatLink(url), url).toBe(true);
    }
  });
  it('rejects arbitrary hosts, suffix tricks, subdomains, credentials and non-HTTPS URLs', () => {
    for (const url of ['https://example.com/', 'https://alcor.exchange.evil.example/',
      'https://evil.alcor.exchange/', 'https://аlcor.exchange/', 'https://alcor.exchange@evil.example/',
      'https://user@alcor.exchange/', 'http://alcor.exchange/', 'https://alcor.exchange:8080/',
      'javascript:alert(1)', 'https://file.onion/']) {
      expect(isAllowedChatLink(url), url).toBe(false);
    }
  });
  it('flags a mixed message without marking its links illegal or fetching them', () => {
    expect(hasUnverifiedChatLinks('https://alcor.exchange/ and https://example.com/')).toBe(true);
    expect(hasUnverifiedChatLinks('hello https://alcor.exchange/')).toBe(false);
    expect(hasUnverifiedChatLinks('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(hasUnverifiedChatLinks('ordinary message')).toBe(false);
    expect(hasUnverifiedChatLinks('https://user@alcor.exchange/')).toBe(true);
    for (const text of ['www.example.com', 'hidden.onion', 'magnet:?xt=abc', 'ipfs://abc'])
      expect(hasUnverifiedChatLinks(text), text).toBe(true);
  });
});

describe('chat link detection', () => {
  it('links web addresses and leaves sentence punctuation outside', () => {
    expect(splitLinks('see https://example.com/a?b=1, then (http://wax.io/x).')).toEqual([
      { type: 'text', text: 'see ' },
      { type: 'link', text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { type: 'text', text: ', then (' },
      { type: 'link', text: 'http://wax.io/x', href: 'http://wax.io/x' },
      { type: 'text', text: ').' },
    ]);
  });
  it('keeps balanced brackets that belong to the address', () => {
    expect(findLinks('https://en.wikipedia.org/wiki/Cheese_(food)')[0].end).toBe(43);
  });
  it('never links other schemes, sign-in names, glued prefixes or bare words', () => {
    for (const text of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'https://bank.com@evil.example/x',
      'https://user:pw@evil.example', 'xhttps://example.com', 'www.example.com', 'https://', 'example.com'])
      expect(findLinks(text), text).toEqual([]);
  });
  it('stops an address at invisible or direction-changing characters', () => {
    const [link] = findLinks('https://example.com/\u202Egnp.exe');
    expect(link.href).toBe('https://example.com/');
  });
});

describe('leaving CHEESECrypt check', () => {
  const origin = 'https://cheesehub.example';
  it('treats only other websites as outside', () => {
    expect(externalTarget('/crypt', origin)).toBeNull();
    expect(externalTarget('https://cheesehub.example/downloads/x.zip', origin)).toBeNull();
    expect(externalTarget('mailto:a@b.c', origin)).toBeNull();
    expect(externalTarget('javascript:void(0)', origin)).toBeNull();
    expect(externalTarget('', origin)).toBeNull();
    expect(externalTarget('https://explorer.alcor.exchange/wax/tx/abc', origin)).toEqual(
      { url: 'https://explorer.alcor.exchange/wax/tx/abc', host: 'explorer.alcor.exchange', insecure: false, lookalike: false });
  });
  it('names the real host and flags unencrypted and look-alike addresses', () => {
    expect(externalTarget('http://example.com:8080/x', origin)).toMatchObject({ host: 'example.com:8080', insecure: true });
    expect(externalTarget('https://аpple.com/', origin)).toMatchObject({ host: 'xn--pple-43d.com', lookalike: true });
  });
});

describe('connection exposure from saved settings', () => {
  it('counts only an exclusive helper on this computer as not direct', () => {
    expect(networkExposure(null, false)).toBe('direct');
    expect(networkExposure(null, true)).toBe('direct');
    expect(networkExposure('http://localhost:8088', false)).toBe('backup');
    expect(networkExposure('https://history.example.com', false)).toBe('backup');
    expect(networkExposure('https://history.example.com', true)).toBe('server');
    expect(networkExposure('http://localhost:8088', true)).toBe('helper');
    expect(networkExposure('http://127.0.0.1:8088', true)).toBe('helper');
    expect(networkExposure('http://localhost.evil.example', true)).toBe('server');
  });
});
