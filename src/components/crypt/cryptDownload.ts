import { jsonForDisk } from '@/lib/cryptMaskedKey';
/** Saves JSON data as a downloaded file. */
export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([jsonForDisk(data, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  // Safari may start reading the blob after the click handler has returned.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function shareableKeyFile(name: string, data: unknown): File {
  return new File([jsonForDisk(data, 2)], name, { type: 'application/json' });
}
