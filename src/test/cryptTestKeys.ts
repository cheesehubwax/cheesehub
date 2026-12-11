/** Test-only helpers: production code never turns a secret into text or a plain key file. */
import { encodeBase64 } from 'tweetnacl-util';
import type { MessagingKey } from '@/lib/cheeseCrypt';
import { withUnmaskedKey, type MaskedKey } from '@/lib/cryptMaskedKey';

export const secretB64 = (k: MaskedKey): string => withUnmaskedKey(k, bytes => encodeBase64(bytes));
export const secretBytes = (k: MaskedKey): Uint8Array => withUnmaskedKey(k, bytes => bytes.slice());

/** A legacy version 1 plain key file as it would sit on disk or in old browser storage. */
export function plainKeyFile(key: MessagingKey): Record<string, unknown> {
  const { retired: _retired, pqc: _pqc, ...rest } = key;
  return { ...rest, secretKey: secretB64(key.secretKey) };
}

/** A key ring with every secret shown as Base64, for whole-ring equality checks. */
export function keyView(key: MessagingKey | null | undefined): unknown {
  if (!key) return key;
  return {
    ...key,
    secretKey: secretB64(key.secretKey),
    ...(key.retired ? { retired: key.retired.map(r => ({ ...r, secretKey: secretB64(r.secretKey) })) } : {}),
    ...(key.pqc ? { pqc: { seed: secretB64(key.pqc.seed), sessions: key.pqc.sessions.map(s => ({ ...s, root: secretB64(s.root) })) } } : {}),
  };
}
