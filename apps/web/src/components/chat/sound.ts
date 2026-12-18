let ctx: AudioContext | null = null;
let last = 0;

/**
 * A short, quiet two-note chime made in the browser (no audio file). Browsers only allow sound
 * after the user has interacted with the page; before that this silently does nothing.
 */
export function playChime(): void {
  const now = performance.now();
  if (now - last < 1500) return; // a burst of messages chimes once
  last = now;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const start = ctx.currentTime + 0.01;
    const notes: [number, number][] = [
      [880, 0],
      [1318.5, 0.09],
    ];
    for (const [freq, at] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, start + at);
      gain.gain.linearRampToValueAtTime(0.06, start + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start + at);
      osc.stop(start + at + 0.4);
    }
  } catch {
    // No audio available.
  }
}
