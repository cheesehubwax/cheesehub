import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DiscoverRoomsDialog, JoinRequests, RoomSettingsDialog } from '@/components/crypt/PublicRooms';
import { CryptRoomShieldBar, QuantumVoiceNotice } from '@/components/crypt/CryptRoomShieldBar';
import { CryptTrustContext } from '@/components/crypt/CryptTrustBadge';
import { generateKey } from '@/lib/cheeseCrypt';
import type { JoinRequest, RoomListing } from '@/lib/cryptRooms';

const pub = generateKey('owner.chz').publicKey;
const settings = (props: Partial<Parameters<typeof RoomSettingsDialog>[0]> = {}) => {
  const onList = vi.fn(async () => true);
  render(<RoomSettingsDialog groupId={'ab'.repeat(8)} groupName="Cheese" members={2} publicKey={pub} listed={false} busy={false} metaCost="0.0101 CHEESE"
    onNameChange={() => {}} onPaint={() => {}} onUpdateMeta={async () => true} onList={onList} onUnlist={async () => true} onClose={() => {}} {...props} />);
  return onList;
};
const box = () => screen.getByRole('checkbox', { name: /Require Quantum Shield/ }) as HTMLInputElement;

describe('room settings: Require Quantum Shield', () => {
  it('is ticked by default for a room that is not listed yet, and the listing carries it', () => {
    const onList = settings();
    expect(box().checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^Pay & list room/ }));
    expect(onList).toHaveBeenCalledWith(expect.objectContaining({ name: 'Cheese' }), true);
  });
  it('lists without it only after the owner unticks the box', () => {
    const onList = settings();
    fireEvent.click(box());
    expect(box().checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /^Pay & list room/ }));
    expect(onList).toHaveBeenCalledWith(expect.anything(), false);
  });
  it('keeps an already listed room as it is', () => {
    settings({ listed: true, initialQuantum: false });
    expect(box().checked).toBe(false);
  });
  it('cannot be required by an owner whose own key lacks Quantum Shield', () => {
    const onUpgradeQuantum = vi.fn();
    const onList = settings({ quantumReady: false, onUpgradeQuantum });
    expect((screen.getByRole('button', { name: /^Pay & list room/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade key' }));
    expect(onUpgradeQuantum).toHaveBeenCalled();
    fireEvent.click(box());
    expect((screen.getByRole('button', { name: /^Pay & list room/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(onList).not.toHaveBeenCalled();
  });
});

describe('join requests to a Quantum Shield room', () => {
  const request: JoinRequest = { groupId: 'ab'.repeat(8), from: 'alice.chz', publicKey: pub, time: 1 };
  const show = (shieldNote: Parameters<typeof JoinRequests>[0]['shieldNote']) => {
    const onAccept = vi.fn();
    render(<CryptTrustContext.Provider value={null as never}><JoinRequests requests={[request]} roomName={() => 'Cheese'} roomFull={() => false} nameFor={a => a}
      onAccept={onAccept} onDecline={() => {}} onBlock={() => {}} shieldNote={shieldNote} /></CryptTrustContext.Provider>);
    return onAccept;
  };
  it('cannot accept a request that came without a shield key, and says why', () => {
    const onAccept = show(() => ({ ok: false, text: 'No Quantum Shield key came with this request' }));
    const accept = screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    fireEvent.click(accept);
    expect(onAccept).not.toHaveBeenCalled();
    expect(screen.getByText(/No Quantum Shield key came with this request/)).toBeInTheDocument();
    expect((screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('accepts a request that carries one', () => {
    const onAccept = show(() => ({ ok: true, text: 'Request carries a Quantum Shield key' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(onAccept).toHaveBeenCalledWith(request);
  });
});

describe('room directory', () => {
  it('marks rooms that require Quantum Shield and prices their request separately', () => {
    const l = (id: string, quantum?: boolean): RoomListing => ({ id: id.repeat(8), name: `Room ${id}`, topic: '', tags: [], publicKey: pub, members: 2, creator: 'owner.chz', time: 1, txId: id, ...(quantum ? { quantum } : {}) });
    render(<DiscoverRoomsDialog open onOpenChange={() => {}} listings={[l('ab', true), l('cd')]} loading={false} refresh={() => {}} account="me.chz"
      roomStatus={() => null} joinCost="0.0101 CHEESE" joinCostFor={x => x.quantum ? '0.1414 CHEESE' : '0.0101 CHEESE'} onAsk={() => {}} />);
    expect(screen.getAllByText(/Quantum Shield required/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Ask to join (0.1414 CHEESE)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask to join (0.0101 CHEESE)' })).toBeInTheDocument();
  });
});

describe('Quantum Shield room status bar', () => {
  const bar = (view: Parameters<typeof CryptRoomShieldBar>[0]['view']) => {
    const onAct = vi.fn(), onUpgrade = vi.fn();
    const r = render(<CryptRoomShieldBar view={view} busy={false} onAct={onAct} onUpgrade={onUpgrade} />);
    return { onAct, onUpgrade, ...r };
  };
  const member = { role: 'member' as const, upgraded: true, linked: false, waitingOwner: false, hasKey: false, cost: '0.1313 CHEESE' };
  const owner = { role: 'owner' as const, upgraded: true, members: 3, linked: 3, waiting: 0, batch: 0, hasKey: true, cost: '0.0000 CHEESE' };
  it('shows nothing once the member holds a shielded key or the owner has shielded everyone', () => {
    expect(bar({ ...member, linked: true, hasKey: true }).container).toBeEmptyDOMElement();
    expect(bar(owner).container).toBeEmptyDOMElement();
  });
  it('asks a member to send their shield key, then only waits', () => {
    const first = bar(member);
    fireEvent.click(screen.getByRole('button', { name: 'Send shield key (0.1313 CHEESE)' }));
    expect(first.onAct).toHaveBeenCalledTimes(1);
    first.unmount();
    bar({ ...member, waitingOwner: true });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/Waiting for the owner to approve/)).toBeInTheDocument();
  });
  it('sends anyone without the key upgrade to the upgrade, never to a paid step', () => {
    const { onAct, onUpgrade } = bar({ ...member, upgraded: false });
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade now' }));
    expect(onUpgrade).toHaveBeenCalled();
    expect(onAct).not.toHaveBeenCalled();
  });
  it('tells the owner who is waiting and who is still unshielded', () => {
    const waiting = bar({ ...owner, linked: 1, waiting: 3, batch: 2, cost: '0.2500 CHEESE' });
    expect(screen.getByRole('button', { name: 'Shield next 2 (0.2500 CHEESE)' })).toBeInTheDocument();
    waiting.unmount();
    const none = bar({ ...owner, linked: 2, hasKey: false, cost: '0.0102 CHEESE' });
    expect(screen.getByRole('button', { name: 'Start shielded room key (0.0102 CHEESE)' })).toBeInTheDocument();
    none.unmount();
    bar({ ...owner, linked: 1 });
    expect(screen.getByText(/1 of 3 members are shielded/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('voice note warning', () => {
  it('says voice is not covered and can be hidden for good', () => {
    const onNever = vi.fn();
    render(<QuantumVoiceNotice onNever={onNever} />);
    expect(screen.getByText(/Voice notes are not covered by Quantum Shield/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't show this again" }));
    expect(onNever).toHaveBeenCalledTimes(1);
  });
});
