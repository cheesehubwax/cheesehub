import { useSyncExternalStore } from 'react';
import { cryptStorage } from './cryptStorage';
import { cryptAudio } from './cryptAudio';

export const MEDIA_CONSENT_KEY = 'cheesecrypt-click-media-v1';
const EVENT = 'crypt-media-consent-change';
export const loadClickMedia = () => cryptStorage.getItem(MEDIA_CONSENT_KEY) === 'on';
export function saveClickMedia(on: boolean) {
  cryptStorage.setItem(MEDIA_CONSENT_KEY, on ? 'on' : 'off');
  if (on) cryptAudio.stop();
  window.dispatchEvent(new Event(EVENT));
}
function subscribe(listener: () => void) {
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}
export const useClickMedia = () => useSyncExternalStore(subscribe, loadClickMedia, () => false);
