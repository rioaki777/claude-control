import { expect, test } from 'vitest';
import { addLayer, addRepo, addSession, emptyBoard } from '../src/server/board.ts';
import { defaultSettings, type Status } from '../src/shared/types.ts';
import { matchKey, nextFocus, nextStopped, recordKey, showKey } from '../src/web/keys.ts';

const ev = (key: string, mods: Partial<KeyboardEvent> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods }) as KeyboardEvent;
const keys = defaultSettings.keys;

test('Mac は ⌘、Windows は Ctrl+Alt で当たる', () => {
  expect(matchKey(ev('j', { metaKey: true }), keys, true)).toBe('nextStopped');
  expect(matchKey(ev('J', { metaKey: true }), keys, true)).toBe('nextStopped');
  expect(matchKey(ev('ArrowUp', { metaKey: true }), keys, true)).toBe('overview');
  expect(matchKey(ev('j', { ctrlKey: true, altKey: true }), keys, false)).toBe('nextStopped');
  expect(matchKey(ev('j', { ctrlKey: true, altKey: true }), keys, true)).toBeNull();
});

test('修飾キーが足りない、余分にある、変換中なら当たらない', () => {
  expect(matchKey(ev('j'), keys, true)).toBeNull();
  expect(matchKey(ev('j', { metaKey: true, shiftKey: true }), keys, true)).toBeNull();
  expect(matchKey(ev('j', { metaKey: true, isComposing: true }), keys, true)).toBeNull();
  expect(matchKey(ev('Escape'), keys, true)).toBeNull();
});

test('押したキーを割り当ての形にし、画面用に表示する', () => {
  expect(recordKey(ev('k', { metaKey: true, shiftKey: true }), true)).toBe('Mod+Shift+K');
  expect(recordKey(ev('k'), true)).toBeNull();
  expect(recordKey(ev('Meta', { metaKey: true }), true)).toBeNull();
  expect(showKey('Mod+ArrowUp', true)).toBe('⌘↑');
  expect(showKey('Mod+Shift+K', false)).toBe('Ctrl+Alt+Shift+K');
});

// 見出し h の下に a b c、その下に d e が並ぶ
const at = (id: string, x: number, y: number, w = 100) => ({ id, x, y, w, h: 40 });
const rects = [at('h', 0, 0, 60), at('a', 10, 50), at('b', 120, 50), at('c', 230, 50), at('d', 10, 100), at('e', 120, 100)];

test('下を押すと、横の位置が最も近い下の行へ移る', () => {
  expect(nextFocus(rects, 'h', 'down')).toBe('a');
  expect(nextFocus(rects, 'b', 'down')).toBe('e');
  expect(nextFocus(rects, 'c', 'down')).toBe('e');
  expect(nextFocus(rects, 'e', 'up')).toBe('b');
  expect(nextFocus(rects, 'c', 'up')).toBe('h');
});

test('左右は同じ行の隣へ移り、端では動かない', () => {
  expect(nextFocus(rects, 'a', 'right')).toBe('b');
  expect(nextFocus(rects, 'c', 'right')).toBe('c');
  expect(nextFocus(rects, 'b', 'left')).toBe('a');
  expect(nextFocus(rects, 'd', 'down')).toBe('d');
});

test('どこにもフォーカスがなければ最初から始める', () => {
  expect(nextFocus(rects, '', 'down')).toBe('h');
  expect(nextFocus([], '', 'down')).toBe('');
});

test('次の停止中は画面の並び順で進み、最後なら先頭に戻る', () => {
  let r = addRepo(emptyBoard(), { path: '/a', name: 'a' });
  const repo = r.id, ids: string[] = [];
  const add = (to: string, status: Status) => { r = addSession(r.board, to, { title: 't' }); r.board.sessions[r.id]!.status = status; ids.push(r.id); };
  r = addLayer(r.board, repo, '層');
  const layer = r.id;
  add(layer, 'question'); add(repo, 'permission'); add(repo, 'working'); add(repo, 'done');
  const [q, p, w] = ids as [string, string, string];
  expect(nextStopped(r.board, null)).toBe(p);
  expect(nextStopped(r.board, p)).toBe(q);
  expect(nextStopped(r.board, q)).toBe(p);
  expect(nextStopped(r.board, w)).toBe(q);
  expect(nextStopped(emptyBoard(), null)).toBeNull();
});
