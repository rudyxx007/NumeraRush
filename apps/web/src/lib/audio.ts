export type SoundKind = 'merge' | 'solve' | 'win' | 'lose' | 'deal';

let context: AudioContext | null = null;

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

function audioContext(): AudioContext | null {
  if (context) return context;
  if (typeof window === 'undefined') return null;

  const Ctor = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
  if (!Ctor) return null;
  try {
    context = new Ctor();
  } catch {
    return null;
  }
  return context;
}

interface ToneSpec {
  notes: number[];
  type: OscillatorType;
  gain: number;
  noteMs: number;
  spacingMs: number;
}

/** Short synthesized tones: no audio files, so nothing extra to download. */
const TONES: Record<SoundKind, ToneSpec> = {
  merge: { notes: [392], type: 'triangle', gain: 0.06, noteMs: 90, spacingMs: 0 },
  deal: { notes: [293.66], type: 'sine', gain: 0.05, noteMs: 110, spacingMs: 0 },
  solve: { notes: [523.25, 659.25], type: 'triangle', gain: 0.07, noteMs: 120, spacingMs: 90 },
  win: {
    notes: [523.25, 659.25, 783.99],
    type: 'triangle',
    gain: 0.08,
    noteMs: 160,
    spacingMs: 95,
  },
  lose: { notes: [311.13, 246.94], type: 'sine', gain: 0.06, noteMs: 180, spacingMs: 110 },
};

const HAPTICS: Record<SoundKind, number | number[]> = {
  merge: 12,
  deal: 8,
  solve: [14, 40, 14],
  win: [18, 45, 18, 45, 28],
  lose: 35,
};

export function playSound(kind: SoundKind): void {
  const ctx = audioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') void ctx.resume();

  const spec = TONES[kind];
  const startAt = ctx.currentTime + 0.01;

  spec.notes.forEach((frequency, index) => {
    const oscillator = ctx.createOscillator();
    const volume = ctx.createGain();
    const begin = startAt + (index * spec.spacingMs) / 1000;
    const end = begin + spec.noteMs / 1000;

    oscillator.type = spec.type;
    oscillator.frequency.setValueAtTime(frequency, begin);
    volume.gain.setValueAtTime(0.0001, begin);
    volume.gain.exponentialRampToValueAtTime(spec.gain, begin + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(volume);
    volume.connect(ctx.destination);
    oscillator.start(begin);
    oscillator.stop(end + 0.02);
  });
}

export function vibrate(kind: SoundKind): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(HAPTICS[kind]);
  } catch {
    // Haptics are a bonus; a refused call must not break the move.
  }
}
