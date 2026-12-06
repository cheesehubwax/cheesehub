import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type AnchorDevice = 'desktop' | 'mobile';
export const defaultAnchorDevice = (): AnchorDevice => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile' : 'desktop';

export function CryptAnchorInstructions({ device, onDevice, waiting }: {
  device: AnchorDevice; onDevice: (device: AnchorDevice) => void; waiting: boolean;
}) {
  return <div className="space-y-3">
    <Tabs value={device} onValueChange={value => { if (value === 'desktop' || value === 'mobile') onDevice(value); }}>
      <TabsList className="grid w-full grid-cols-2" aria-label="Your Anchor wallet">
        <TabsTrigger value="desktop" disabled={waiting}>Anchor Desktop</TabsTrigger>
        <TabsTrigger value="mobile" disabled={waiting}>Anchor Mobile</TabsTrigger>
      </TabsList>
    </Tabs>
    <p className="text-sm text-muted-foreground">{device === 'desktop'
      ? 'Approve the request in Anchor Desktop, then return here. If its window is hidden, check your taskbar or Dock.'
      : 'Open the request in Anchor Mobile. If you are on a computer, scan the wallet QR code with Anchor on your phone. Approve, then return to this same browser tab.'}</p>
    {waiting && <p role="status" className="text-sm text-cheese">Waiting for Anchor to return your approval…</p>}
    <p className="text-xs text-muted-foreground">Keep this tab open. If Anchor offers “sign manually” after you already approved, wait for the result rather than signing again.</p>
  </div>;
}