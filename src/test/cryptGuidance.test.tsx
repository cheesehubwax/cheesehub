import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GUIDANCE_KEY, hideGuidance, isGuidanceHidden, loadHiddenGuidance, parseHiddenGuidance, showAllGuidance } from '@/lib/cryptGuidance';
import { saveCustomEndpoint } from '@/lib/cryptNetworkPrivacy';
import { CryptLinkShield } from '@/components/crypt/CryptLinkShield';
import { CryptConnectionNotice } from '@/components/crypt/CryptConnectionNotice';
import { CryptKeyAgeBanner } from '@/components/crypt/CryptKeyAgeBanner';
import { QuantumUpgradeBanner } from '@/components/crypt/CryptQuantumUpgrade';
import { CryptMentionText } from '@/components/crypt/CryptMentionText';
import { CryptPrivacyDialog } from '@/components/crypt/CryptPrivacyDialog';

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

describe('"don\'t show again" choices', () => {
  it('hides one warning without touching the others and can show all again', () => {
    expect(isGuidanceHidden('external-link')).toBe(false);
    hideGuidance('external-link'); hideGuidance('external-link');
    expect(loadHiddenGuidance()).toEqual(['external-link']);
    expect(isGuidanceHidden('key-age')).toBe(false);
    showAllGuidance();
    expect(loadHiddenGuidance()).toEqual([]);
  });
  it('shows warnings again when the saved value is damaged or names unknown warnings', () => {
    expect(parseHiddenGuidance('not json')).toEqual([]);
    expect(parseHiddenGuidance('{"external-link":true}')).toEqual([]);
    expect(parseHiddenGuidance('["youtube-direct","key-age","key-age",5,"toString"]')).toEqual(['key-age']);
  });
});

describe('outside link warning', () => {
  const mount = () => render(<><CryptLinkShield />
    <a href="https://evil.example/path">outside</a>
    <a href="/crypt" onClick={e => e.preventDefault()}>inside</a>
    <a href="/downloads/helper.mjs" download onClick={e => e.preventDefault()}>file</a>
    <a href="mailto:team@example.com" onClick={e => e.preventDefault()}>mail</a></>);
  const clickLink = (name: string) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => { screen.getByRole('link', { name }).dispatchEvent(event); });
    return event;
  };

  it('pauses on the warning, names the site and opens nothing until confirmed', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mount();
    expect(clickLink('outside').defaultPrevented).toBe(true);
    expect(screen.getByRole('alertdialog', { name: '↗️ You are leaving CHEESECrypt' })).toHaveTextContent('evil.example');
    fireEvent.click(screen.getByRole('button', { name: 'Stay here' }));
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    clickLink('outside');
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(open).toHaveBeenCalledExactlyOnceWith('https://evil.example/path', '_blank', 'noopener,noreferrer');
    expect(isGuidanceHidden('external-link')).toBe(false);
  });

  it('leaves this site, downloads and email links alone', () => {
    mount();
    for (const name of ['inside', 'file', 'mail']) { clickLink(name); expect(screen.queryByRole('alertdialog'), name).toBeNull(); }
  });

  it('remembers the box only when the link is opened, then stops warning', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    mount();
    clickLink('outside');
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't warn me again before opening links" }));
    fireEvent.click(screen.getByRole('button', { name: 'Stay here' }));
    expect(isGuidanceHidden('external-link')).toBe(false);
    clickLink('outside');
    expect(screen.getByRole('checkbox', { name: "Don't warn me again before opening links" })).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't warn me again before opening links" }));
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(isGuidanceHidden('external-link')).toBe(true);
    screen.getByRole('link', { name: 'outside' }).addEventListener('click', e => e.preventDefault());
    clickLink('outside');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('warns about unencrypted addresses', () => {
    render(<><CryptLinkShield /><a href="http://plain.example/">plain</a></>);
    clickLink('plain');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('not encrypted');
  });
});

describe('chat links', () => {
  it('renders ecosystem addresses as no-referrer links beside mentions and keeps the text unchanged', () => {
    const { container } = render(<p><CryptMentionText text="@alice look https://alcor.exchange/x. ok" account="alice" /></p>);
    expect(container.textContent).toBe('@alice look https://alcor.exchange/x. ok');
    const link = screen.getByRole('link', { name: 'https://alcor.exchange/x' });
    expect(link.getAttribute('href')).toBe('https://alcor.exchange/x');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.getByText('@alice')).toBeInTheDocument();
  });
  it('leaves script addresses as plain text', () => {
    render(<p><CryptMentionText text="javascript:alert(1) https://a:b@evil.example" account="alice" /></p>);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('notices with a "don\'t show again" box', () => {
  it('shows the direct connection notice until its box is ticked', () => {
    const onOpenPrivacy = vi.fn();
    render(<CryptConnectionNotice onOpenPrivacy={onOpenPrivacy} />);
    expect(screen.getByRole('status')).toHaveTextContent('Direct connection');
    fireEvent.click(screen.getByRole('button', { name: 'Privacy settings' }));
    expect(onOpenPrivacy).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't show this again" }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(loadHiddenGuidance()).toEqual(['direct-connection']);
  });
  it('shows no direct connection notice with an exclusive helper on this computer', () => {
    saveCustomEndpoint('http://localhost:8088', true);
    render(<CryptConnectionNotice onOpenPrivacy={vi.fn()} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('still warns when public servers remain as backup', () => {
    saveCustomEndpoint('http://localhost:8088', false);
    render(<CryptConnectionNotice onOpenPrivacy={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('still used as backup');
  });
  it('offers the box on the key age and Quantum Shield banners', () => {
    const never = vi.fn();
    render(<><CryptKeyAgeBanner ageDays={120} onRotate={vi.fn()} onSnooze={vi.fn()} onNever={() => never('key')} />
      <QuantumUpgradeBanner onUpgrade={vi.fn()} onLater={vi.fn()} onNever={() => never('quantum')} /></>);
    const boxes = screen.getAllByRole('checkbox', { name: "Don't show this again" });
    expect(boxes).toHaveLength(2);
    fireEvent.click(boxes[0]); fireEvent.click(boxes[1]);
    expect(never.mock.calls).toEqual([['key'], ['quantum']]);
  });
  it('lists hidden warnings in Privacy settings and brings them all back', () => {
    hideGuidance('external-link'); hideGuidance('key-age');
    render(<CryptPrivacyDialog open onOpenChange={vi.fn()} mode="standard" setMode={vi.fn()} loadFullHistory={vi.fn()}
      idleMinutes={30} setIdleMinutes={vi.fn()} shieldOn={false} setShieldOn={vi.fn()} hardening={{ cold: false }} setHardening={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Warnings & tips/ }));
    expect(screen.getByRole('button', { name: /Warnings & tips/ })).toHaveTextContent('2 hidden on this device.');
    fireEvent.click(screen.getByRole('button', { name: 'Show all warnings and tips again' }));
    expect(localStorage.getItem(GUIDANCE_KEY)).toBeNull();
    expect(screen.getByRole('button', { name: 'Show all warnings and tips again' })).toBeDisabled();
  });
});
