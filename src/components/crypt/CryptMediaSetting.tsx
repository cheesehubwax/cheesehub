import { saveClickMedia, useClickMedia } from '@/lib/cryptMediaConsent';

export function CryptMediaSetting() {
  const on = useClickMedia();
  return <div className="space-y-2">
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={on} onChange={e => saveClickMedia(e.target.checked)} />
      <span>Click to load media
        <span className="block text-xs">Keep NFT pictures, details and wallet NFT previews hidden until you click. Sound effects never autoplay while this is on; click their picture to play. Local pixel avatars stay visible. Off by default, on this device only.</span>
      </span>
    </label>
    <p className="text-xs">Loading can reveal which content you requested and when to a gateway, and your IP address on a direct connection. Your existing Tor helper rules still apply, but Tor does not remove all tracking risk. YouTube always requires a play choice and uses mirrors only, with no direct fallback. This cannot undo requests already made.</p>
  </div>;
}
