import { beforeEach, expect, test } from 'vitest';
import { addLayer, addRepo, addSession, emptyBoard, ensureLayerPath, findContainer, move, remove, rename, setCollapsed } from '../src/server/board.ts';
import type { Board } from '../src/shared/types.ts';

let board: Board, repo: string, a: string, b: string, c: string;
beforeEach(() => {
  let r = addRepo(emptyBoard(), { path: '/w/shop', name: 'shop' }); repo = r.id;
  r = addLayer(r.board, repo, 'a'); a = r.id;
  r = addLayer(r.board, a, 'b'); b = r.id;
  r = addLayer(r.board, b, 'c'); c = r.id;
  board = r.board;
});

test('層は3段まで', () => expect(() => addLayer(board, c, 'd')).toThrow('層は3段までです'));

test('子を持つ層を動かしても3段を超えない', () => {
  const x = addLayer(board, repo, 'x'), y = addLayer(x.board, x.id, 'y');
  expect(() => move(y.board, x.id, b, 0)).toThrow('層は3段までです');
  const ok = move(y.board, x.id, a, 0);
  expect(ok.repos[0]!.layers[0]!.layers.map(l => l.name)).toEqual(['x', 'b']);
});

test('層を自分の中へ動かせない', () => expect(() => move(board, a, b, 0)).toThrow('自分の中には移動できません'));

test('中身のある層は消せず、空なら消せる', () => {
  expect(() => remove(board, a)).toThrow('中身のある層は削除できません');
  expect(remove(board, c).repos[0]!.layers[0]!.layers[0]!.layers).toEqual([]);
});

test('セッションは repo の直下にも層にも置け、afterSessionId の直後に入る', () => {
  const s1 = addSession(board, repo, { title: '1' }), s2 = addSession(s1.board, repo, { title: '2' });
  const s3 = addSession(s2.board, repo, { title: '3', purpose: '目的', parentId: s1.id }, s1.id);
  expect(s3.board.repos[0]!.sessionIds).toEqual([s1.id, s3.id, s2.id]);
  expect(s3.board.sessions[s3.id]).toMatchObject({ title: '3', purpose: '目的', background: '', parentId: s1.id, status: 'idle', tasks: null, hasConversation: false });
  const deep = addSession(s3.board, c, { title: '4' });
  expect(findContainer(deep.board, deep.id)).toEqual({ repoId: repo, containerId: c });
});

test('セッションを層へ移し、削除できる', () => {
  const s = addSession(board, repo, { title: '1' });
  const moved = move(s.board, s.id, c, 0);
  expect(moved.repos[0]!.sessionIds).toEqual([]);
  expect(findContainer(moved, s.id).containerId).toBe(c);
  expect(remove(moved, s.id).sessions).toEqual({});
});

test('ensureLayerPath は同じ名前の層を再利用し、足りない層だけを作る', () => {
  const first = ensureLayerPath(board, repo, ['a', '新規']), second = ensureLayerPath(first.board, repo, ['a', '新規']);
  expect(second.id).toBe(first.id);
  expect(second.board.repos[0]!.layers).toHaveLength(1);
  expect(() => ensureLayerPath(board, repo, ['a', 'b', 'c', 'd'])).toThrow('層は3段までです');
  expect(ensureLayerPath(board, repo, []).id).toBe(repo);
});

test('名前の変更と開閉。元の盤面は変わらない', () => {
  const before = structuredClone(board);
  expect(rename(board, a, ' 決済 ').repos[0]!.layers[0]!.name).toBe('決済');
  expect(setCollapsed(board, repo, true).repos[0]!.collapsed).toBe(true);
  const s = addSession(board, repo, { title: '1' });
  expect(rename(s.board, s.id, '新').sessions[s.id]!.title).toBe('新');
  expect(board).toEqual(before);
});

test.each(['', '  '])('空の名前「%s」は拒否する', name => {
  expect(() => addLayer(board, repo, name)).toThrow('名前を入力してください');
  expect(() => addSession(board, repo, { title: name })).toThrow('名前を入力してください');
  expect(() => rename(board, a, name)).toThrow('名前を入力してください');
});

test('同じパスの repo は増やさない', () => {
  const again = addRepo(board, { path: '/w/shop', name: 'shop' });
  expect(again.id).toBe(repo);
  expect(again.board.repos).toHaveLength(1);
});

test('ない ID は理由を付けて拒否する', () => expect(() => rename(board, 'zzz', 'x')).toThrow('対象が見つかりません'));
