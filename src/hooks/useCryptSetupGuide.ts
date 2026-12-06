import { useCallback, useEffect, useRef, useState } from 'react';
import { sealKey, type LockedKeyFile } from '@/lib/cryptKeyLock';
import type { MessagingKey } from '@/lib/cheeseCrypt';

export interface CryptSetupApproval { step: 1 | 2; waiting: boolean; failed: boolean }

/** Presentation gates only: the original seal bytes and verification remain unchanged. */
export function useCryptSetupGuide(account: string, signer: (publicKey: string) => Promise<string>) {
  const [approval, setApproval] = useState<CryptSetupApproval | null>(null);
  const gate = useRef<{ resolve: () => void; reject: (error: Error) => void } | null>(null);
  const generation = useRef(0);
  useEffect(() => () => {
    generation.current++;
    gate.current?.reject(new Error('Setup paused. Return to this account to finish for free.'));
    gate.current = null;
  }, [account]);

  const approve = useCallback(() => {
    const pending = gate.current;
    if (!pending) return;
    gate.current = null;
    setApproval(previous => previous ? { ...previous, waiting: true } : null);
    pending.resolve();
  }, []);
  const pause = useCallback(() => {
    gate.current?.reject(new Error('Setup paused. Your payment is kept; retry locking for free.'));
    gate.current = null;
    setApproval(null);
  }, []);

  const seal = useCallback(async (key: MessagingKey, checkpoint: (file: LockedKeyFile) => void) => {
    const run = ++generation.current;
    let step: 1 | 2 = 1;
    const current = () => {
      if (run !== generation.current) throw new Error('The account changed. Setup was paused.');
    };
    try {
      return await sealKey(async publicKey => {
        let failed = false;
        for (;;) {
          current();
          await new Promise<void>((resolve, reject) => {
            gate.current = { resolve, reject };
            setApproval({ step, waiting: false, failed });
          });
          current();
          let signature: string;
          try { signature = await signer(publicKey); }
          catch { current(); failed = true; continue; }
          current();
          step = 2;
          return signature;
        }
      }, key, account, checkpoint);
    } finally {
      if (run === generation.current) { gate.current = null; setApproval(null); }
    }
  }, [account, signer]);
  return { approval, approve, pause, seal };
}