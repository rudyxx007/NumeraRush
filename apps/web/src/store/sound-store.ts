import { create } from 'zustand';
import { type SoundKind, playSound, vibrate } from '../lib/audio';

const STORAGE_KEY = 'numera-rush:sound';

function readMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'muted';
  } catch {
    return false;
  }
}

interface SoundStore {
  muted: boolean;
  toggleMuted: () => void;
  play: (kind: SoundKind) => void;
}

export const useSoundStore = create<SoundStore>((set, get) => ({
  muted: readMuted(),

  toggleMuted: () => {
    const muted = !get().muted;
    try {
      localStorage.setItem(STORAGE_KEY, muted ? 'muted' : 'on');
    } catch {
      // Storage is optional; the choice still holds for this session.
    }
    set({ muted });
    // Give a short confirmation when sound comes back on.
    if (!muted) playSound('deal');
  },

  play: (kind) => {
    if (get().muted) return;
    playSound(kind);
    vibrate(kind);
  },
}));
