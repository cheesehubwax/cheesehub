// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { CryptAbout } from '@/components/crypt/CryptAbout';
import { CryptFaq } from '@/components/crypt/CryptFaq';
import { CryptHero } from '@/components/crypt/CryptHero';

describe('CHEESECrypt FAQ', () => {
  it('opens beside Info and expands and collapses an answer', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><CryptHero /></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'Open CHEESECrypt FAQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'CHEESECrypt FAQ' });
    const question = within(dialog).getByRole('button', { name: 'Who can read my messages?' });

    await user.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'true');
    await user.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens from inside the Info guide', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><CryptAbout><div>CHEESECrypt</div></CryptAbout></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'Open CHEESECrypt guide' }));
    await user.click(screen.getByRole('button', { name: 'Open CHEESECrypt FAQ from Info' }));

    expect(await screen.findByRole('dialog', { name: 'CHEESECrypt FAQ' })).toBeInTheDocument();
  });

  it('links the privacy answers to the site-wide Privacy Policy', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><CryptFaq><button type="button">FAQ test</button></CryptFaq></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'FAQ test' }));
    const dialog = await screen.findByRole('dialog', { name: 'CHEESECrypt FAQ' });
    await user.click(within(dialog).getByRole('button', { name: 'Does CHEESECrypt hide my IP address?' }));

    expect(within(dialog).getByRole('link', { name: 'CHEESEHub Privacy Policy' })).toHaveAttribute('href', '/privacy');
  });

  it('opens external further-reading links without sharing the opener or referrer', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><CryptFaq><button type="button">FAQ test</button></CryptFaq></MemoryRouter>);

    await user.click(screen.getByRole('button', { name: 'FAQ test' }));
    const dialog = await screen.findByRole('dialog', { name: 'CHEESECrypt FAQ' });
    await user.click(within(dialog).getByRole('button', { name: 'Does CHEESECrypt hide my IP address?' }));
    const link = within(dialog).getByRole('link', { name: 'The Tor Project' });

    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
  });
});
