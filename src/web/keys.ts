import type { Board, KeyAction, Settings } from '../shared/types.ts';
import { allSessions, isStopped } from './labels.ts';

type Dir = 'up' | 'down' | 'left' | 'right';
interface Rect { id: string; x: number; y: number; w: number; h: number }

const upper = (key: string) => (key.length === 1 ? key.toUpperCase() : key);

/** 押したキーを 'Mod+J' の形にする。Mod は Mac では ⌘、それ以外では Ctrl+Alt */
export function recordKey(e: KeyboardEvent, isMac: boolean): string | null {
  const mod = isMac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && e.altKey && !e.metaKey;
  if (!mod || e.isComposing || ['Meta', 'Control', 'Alt', 'Shift', ' ', '+'].includes(e.key)) return null;
  return `Mod+${e.shiftKey ? 'Shift+' : ''}${upper(e.key)}`;
}

export function matchKey(e: KeyboardEvent, keys: Settings['keys'], isMac: boolean): KeyAction | null {
  const k = recordKey(e, isMac);
  return k ? ((Object.keys(keys) as KeyAction[]).find(a => keys[a] === k) ?? null) : null;
}

export function showKey(key: string, isMac: boolean): string {
  const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  const parts = key.split('+').map(p => arrows[p] ?? p);
  return isMac ? parts.join('').replace('Mod', '⌘').replace('Shift', '⇧') : parts.join('+').replace('Mod', 'Ctrl+Alt');
}

const best = (rs: Rect[], score: (r: Rect) => number) => rs.reduce<Rect | undefined>((a, r) => (!a || score(r) < score(a) ? r : a), undefined);

export function nextFocus(rects: Rect[], current: string, dir: Dir): string {
  const c = rects.find(r => r.id === current);
  if (!c) return rects[0]?.id ?? '';
  if (dir === 'left' || dir === 'right') {
    const side = rects.filter(r => r.y < c.y + c.h && r.y + r.h > c.y && (dir === 'left' ? r.x < c.x : r.x > c.x));
    return best(side, r => Math.abs(r.x - c.x))?.id ?? current;
  }
  const ahead = rects.filter(r => (dir === 'up' ? r.y + r.h <= c.y + 1 : r.y >= c.y + c.h - 1));
  const near = best(ahead, r => (dir === 'up' ? -r.y : r.y));
  return best(ahead.filter(r => Math.abs(r.y - near!.y) <= 4), r => Math.abs(r.x - c.x))?.id ?? current;
}

/** 画面の並び順で、current の次に止まっているセッション */
export function nextStopped(b: Board, current: string | null): string | null {
  const all = allSessions(b), at = all.findIndex(s => s.id === current);
  return [...all.slice(at + 1), ...all.slice(0, at + 1)].find(isStopped)?.id ?? null;
}
