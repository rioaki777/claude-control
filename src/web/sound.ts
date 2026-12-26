import { useSyncExternalStore } from 'react';

const ctx = new AudioContext();

// ブラウザは、画面を一度操作するまで音を出せない
const wake = () => { if (ctx.state !== 'running') void ctx.resume(); };
for (const e of ['pointerdown', 'keydown'] as const) addEventListener(e, wake, true);

export const useSoundReady = (): boolean =>
  useSyncExternalStore(f => { ctx.addEventListener('statechange', f); return () => ctx.removeEventListener('statechange', f); }, () => ctx.state === 'running');

function beep(hz: number, after: number, length: number): void {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + after;
  o.frequency.value = hz;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.25, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + length);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + length);
}

export function play(sound: 'attention' | 'done'): void {
  if (ctx.state !== 'running') return;
  if (sound === 'done') return beep(523, 0, 0.5);
  beep(988, 0, 0.18);
  beep(988, 0.22, 0.3);
}
