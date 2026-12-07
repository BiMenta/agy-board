// Zero-dependency gentle Web Audio chimes for Pomodoro / Break notifications

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedCtx) sharedCtx = new Ctor();
    if (sharedCtx.state === "suspended") {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  peakGain = 0.08,
  type: OscillatorType = "sine"
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/** Warm two-note chime (C5 -> G5) when a Pomodoro focus session completes. */
export function playFocusCompleteChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.42, 0.075, "sine");
  playTone(ctx, 1046.5, 0, 0.28, 0.02, "triangle");
  playTone(ctx, 783.99, 0.18, 0.52, 0.08, "sine");
}

/** Crisp gentle chime (G4 -> C5) when a rest break finishes. */
export function playBreakEndChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 392.0, 0, 0.32, 0.07, "sine");
  playTone(ctx, 523.25, 0.16, 0.45, 0.075, "sine");
}

/** Very subtle confirmation note when user enables timer sound. */
export function playSoftTick(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 659.25, 0, 0.16, 0.045, "sine");
}
