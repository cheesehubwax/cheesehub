import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CryptSetupApproval } from '@/hooks/useCryptSetupGuide';
import { CryptAnchorInstructions, type AnchorDevice } from './CryptAnchorInstructions';

export function CryptSetupApprovalDialog({ approval, device, onDevice, onApprove, onPause }: {
  approval: CryptSetupApproval; device: AnchorDevice; onDevice: (device: AnchorDevice) => void;
  onApprove: () => void; onPause: () => void;
}) {
  return <Dialog open onOpenChange={open => { if (!open && !approval.waiting) onPause(); }}>
    <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto" onEscapeKeyDown={event => { if (approval.waiting) event.preventDefault(); }} onPointerDownOutside={event => event.preventDefault()}>
      <DialogHeader>
        <p className="text-xs font-medium text-cheese">Step {approval.step + 1} of 4 · Free · 0 CHEESE</p>
        <DialogTitle>{approval.step === 1 ? '🔐 Lock your messaging key' : '🔐 Verify your key unlocks'}</DialogTitle>
        <DialogDescription>{approval.step === 1
          ? 'Your creation payment is confirmed. This free signature locks your new key to your Anchor wallet.'
          : 'The first lock signature is complete. This second free signature checks that the same wallet can open your locked backup.'}</DialogDescription>
      </DialogHeader>
      <p className="text-sm text-muted-foreground">Anchor shows an expired 0 CHEESE transfer. It is signed only, never sent to the blockchain. No more creation fee is charged.</p>
      <CryptAnchorInstructions device={device} onDevice={onDevice} waiting={approval.waiting} />
      {approval.failed && <p role="alert" className="text-sm text-destructive">Anchor did not return a usable signature. Retry this free step when ready; your key and payment are kept.</p>}
      <Button disabled={approval.waiting} onClick={onApprove}>{approval.waiting ? 'Waiting for Anchor…' : approval.failed ? 'Retry this free signature' : `Approve lock signature ${approval.step} (Free)`}</Button>
      <Button variant="ghost" disabled={approval.waiting} onClick={onPause}>Pause setup</Button>
    </DialogContent>
  </Dialog>;
}