export type Signal = 'success' | 'warn' | 'error' | 'photo';

const SIGNALS: Record<Signal, { tones: number[]; vibrate: number | number[]; color: string }> = {
  success: { tones: [1200], vibrate: 80, color: '#22c55e' },
  warn: { tones: [700, 700], vibrate: [80, 60, 80], color: '#f59e0b' },
  error: { tones: [220, 180], vibrate: [150, 80, 150], color: '#ef4444' },
  photo: { tones: [900], vibrate: 40, color: '#ffffff' },
};

let audio: AudioContext | null = null;

/** Ton erst nach einer Berührung möglich; iOS unterbricht den Kontext nach App-Wechseln. */
export function unlockAudio(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state !== 'running') void audio.resume().catch(() => {});
  } catch {
    audio = null;
  }
}

function beep(tones: number[]): void {
  if (!audio || audio.state !== 'running') return;
  tones.forEach((frequency, i) => {
    const start = audio!.currentTime + i * 0.14;
    const oscillator = audio!.createOscillator();
    const gain = audio!.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.25, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
    oscillator.connect(gain).connect(audio!.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.12);
  });
}

export function signal(kind: Signal): void {
  const { tones, vibrate, color } = SIGNALS[kind];
  beep(tones);
  navigator.vibrate?.(vibrate);
  const flash = document.createElement('div');
  flash.className = 'flash';
  flash.style.background = color;
  flash.addEventListener('animationend', () => flash.remove());
  document.body.append(flash);
}
