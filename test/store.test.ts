import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { addRepo, addSession, emptyBoard } from '../src/server/board.ts';
import { loadBoard, Saver } from '../src/server/store.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'cctl-')); });

test('保存がなければ空の盤面', () => expect(loadBoard(path.join(dir, 'none')).repos).toEqual([]));

test('途中で切れた board.json は別名で残し、空の盤面を返す', () => {
  writeFileSync(path.join(dir, 'board.json'), '{"version":1,"repos":[{"na');
  expect(loadBoard(dir).repos).toEqual([]);
  expect(readdirSync(dir).some(f => /^board\.broken-\d+\.json$/.test(f))).toBe(true);
});

test('形の違う board.json も別名で残す', () => {
  writeFileSync(path.join(dir, 'board.json'), '{"version":1}');
  expect(loadBoard(dir).repos).toEqual([]);
  expect(readdirSync(dir)).toHaveLength(1);
  expect(readdirSync(dir)[0]).toMatch(/broken/);
});

test('保存して読み込むと、判断項目を空にし、状態を stopped にする', async () => {
  const r = addRepo(emptyBoard(), { path: '/w/shop', name: 'shop' });
  const s = addSession(r.board, r.id, { title: '検索', purpose: '速くする' });
  s.board.sessions[s.id] = { ...s.board.sessions[s.id]!, status: 'permission', decisions: [{ id: 'd', kind: 'plan', plan: 'x' }], tasks: [{ id: '1', subject: '計測', status: 'pending' }] };
  const saver = new Saver(dir, 5);
  saver.schedule(emptyBoard());
  saver.schedule(s.board);
  await saver.flush();
  expect(readFileSync(path.join(dir, 'board.json'), 'utf8')).not.toContain('"plan"');
  expect(loadBoard(dir).sessions[s.id]).toMatchObject({ title: '検索', purpose: '速くする', status: 'stopped', decisions: [], tasks: [{ subject: '計測' }] });
  expect(readdirSync(dir)).toEqual(['board.json']);
});

test('まだ指示のないセッションも stopped で戻る。設定の足りない項目は初期値で補う', () => {
  const b = emptyBoard();
  writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ ...b, settings: { sound: false } }));
  expect(loadBoard(dir).settings).toEqual({ ...b.settings, sound: false });
  expect(readFileSync(path.join(dir, 'board.json'), 'utf8')).toContain('"sound":false');
});

test('保存された会話の ID が引数の形なら、会話なしとして扱う', () => {
  const r = addRepo(emptyBoard(), { path: '/w/shop', name: 'shop' }), s = addSession(r.board, r.id, { title: 'x' });
  Object.assign(s.board.sessions[s.id]!, { claudeSessionId: '--allowedTools=Bash', hasConversation: true });
  writeFileSync(path.join(dir, 'board.json'), JSON.stringify(s.board));
  expect(loadBoard(dir).sessions[s.id]).toMatchObject({ hasConversation: false });
});
