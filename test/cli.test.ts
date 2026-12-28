import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { addRepo } from '../src/server/board.ts';
import { startServer } from '../src/server/http.ts';
import { Manager } from '../src/server/manager.ts';

let m: Manager, server: Awaited<ReturnType<typeof startServer>>, id: string, env: Record<string, string>;
beforeEach(async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'cctl-c-'));
  m = new Manager({ home, url: '', claude: [process.execPath, path.resolve('test/fake-claude.mjs')] });
  server = await startServer({ manager: m, port: 0, webDir: home });
  let repo = '';
  m.update(b => { const r = addRepo(b, { path: home, name: 'shop' }); repo = r.id; return r.board; });
  id = m.place(repo, { title: '親', purpose: 'p' });
  env = { CCTL_URL: server.url, CCTL_TOKEN: m.issueToken(id) };
});
afterEach(async () => { await m.shutdown(); await server.close(); });

function cctl(args: string[], input = '', e: Record<string, string> = env) {
  const p = spawn(process.execPath, [path.resolve('src/cli/main.ts'), ...args], { env: { ...process.env, CLAUDECODE: '', CCTL_URL: '', CCTL_TOKEN: '', ...e } });
  let out = '', err = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
  p.stdin.end(input);
  return { p, done: new Promise<{ code: number | null; out: string; err: string }>(ok => p.on('close', code => ok({ code, out, err }))) };
}
const until = (f: () => unknown) => vi.waitFor(() => { if (!f()) throw new Error('まだ'); }, { timeout: 8000, interval: 20 });
const ask = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'c', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: '色は？', options: [{ label: '赤' }] }] } });
const s = () => m.board.sessions[id]!;

test('hook は回答されるまで待ち、回答の JSON を出力する', async () => {
  const c = cctl(['hook'], ask);
  await until(() => s().decisions.length);
  await new Promise(r => setTimeout(r, 2000));
  m.answer(id, s().decisions[0]!.id, { kind: 'question', answers: { '色は？': ['赤'] } });
  const r = await c.done;
  expect(r).toMatchObject({ code: 0, err: '' });
  expect(JSON.parse(r.out).hookSpecificOutput.updatedInput.answers).toEqual({ '色は？': '赤' });
});

test('待っている hook が終了すると判断項目が消える', async () => {
  const c = cctl(['hook'], ask);
  await until(() => s().decisions.length);
  c.p.kill();
  await until(() => !s().decisions.length);
});

test('アプリに接続できない hook は、何も出力せず終了コード 0', async () => {
  const gone = { CCTL_URL: 'http://127.0.0.1:9', CCTL_TOKEN: 'x' };
  expect(await cctl(['hook'], ask, gone).done).toEqual({ code: 0, out: '', err: '' });
  expect(await cctl(['hook'], ask, {}).done).toEqual({ code: 0, out: '', err: '' });
  expect(await cctl(['hook'], '壊れた入力').done).toEqual({ code: 0, out: '', err: '' });
});

test('overview で目的と背景を登録する', async () => {
  expect((await cctl(['overview', '--purpose', '速くする', '--background', '今は3秒']).done).code).toBe(0);
  expect(s()).toMatchObject({ purpose: '速くする', background: '今は3秒' });
  expect(await cctl(['overview']).done).toMatchObject({ code: 1, err: expect.stringContaining('--purpose') });
});

test('remaining で残りを登録し、--none で空にする', async () => {
  expect((await cctl(['remaining', '画面の確認', '計測']).done).code).toBe(0);
  expect(s().tasks?.map(t => t.subject)).toEqual(['画面の確認', '計測']);
  expect((await cctl(['remaining', '--none']).done).code).toBe(0);
  expect(s().tasks).toEqual([]);
  expect(await cctl(['remaining']).done).toMatchObject({ code: 1, err: expect.stringContaining('--none') });
});

test('add で層を指定して追加し、最初の指示を渡す', async () => {
  const r = await cctl(['add', '--title', '画面', '--purpose', '直す', '--background', '古い', '--layer', '検索/一覧', '--prompt', '始めて']).done;
  expect(r).toMatchObject({ code: 0, out: expect.stringContaining('開始するまで動きません') });
  const child = Object.values(m.board.sessions).find(x => x.parentId === id)!;
  expect(child).toMatchObject({ title: '画面', purpose: '直す', background: '古い' });
  expect(m.board.repos[0]!.layers[0]).toMatchObject({ name: '検索', layers: [{ name: '一覧', sessionIds: [child.id] }] });
  expect(child).toMatchObject({ status: 'waiting', prompt: '始めて' });
  expect(m.terminal(child.id)).toBeUndefined();
  m.start([child.id]);
  await until(() => m.board.sessions[child.id]!.status === 'working');
});

test('add は上限のとき理由を標準エラーに出し、終了コード 1', async () => {
  m.update(b => ({ ...b, settings: { ...b.settings, addLimit: 1 } }));
  m.place(m.board.repos[0]!.id, { title: 'x', parentId: id });
  expect(await cctl(['add', '--title', 'y']).done).toMatchObject({ code: 1, out: '', err: expect.stringContaining('同時に追加できるのは1件まで') });
});

test('アプリの外の add は案内を出し、終了コード 1', async () =>
  expect(await cctl(['add', '--title', 'y'], '', {}).done).toMatchObject({ code: 1, err: expect.stringContaining('アプリが起動したセッションの中で実行してください') }));

test('知らない命令と引数には使い方を出す', async () => {
  expect(await cctl(['nothing']).done).toMatchObject({ code: 1, err: expect.stringContaining('使い方') });
  expect(await cctl(['add', '--titel', 'y']).done).toMatchObject({ code: 1, err: expect.stringContaining('--titel') });
});

test('Claude Code の中では start を断る', async () => {
  for (const e of [{ CLAUDECODE: '1' }, { CCTL_TOKEN: 'x' }] as Record<string, string>[])
    expect(await cctl(['start', '--port', '0', '--no-open'], '', e).done).toMatchObject({ code: 1, out: '', err: expect.stringContaining('Claude Code の中からは起動できません') });
});

test('start は Enter で新しい URL を出し、ログインを知らせる', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'cctl-c-'));
  const p = spawn(process.execPath, [path.resolve('src/cli/main.ts'), 'start', '--port', '0', '--no-open'],
    { env: { ...process.env, CLAUDECODE: '', CCTL_URL: '', CCTL_TOKEN: '', CCTL_HOME: home, CCTL_CLAUDE: JSON.stringify([process.execPath]) } });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  const urls = () => out.match(/http:\S+login\S+/g) ?? [];
  await until(() => urls().length === 1);
  p.stdin.write('\n');
  await until(() => urls().length === 2);
  const [first, second] = urls();
  expect((await fetch(first!, { redirect: 'manual' })).status).toBe(401);
  expect((await fetch(second!, { redirect: 'manual' })).status).toBe(302);
  await until(() => out.includes('ログインしました'));
  p.kill();
});

test('list で追加したセッションを表示し、close で閉じる', async () => {
  expect(await cctl(['list']).done).toMatchObject({ code: 0, out: expect.stringContaining('追加したセッションはありません') });
  const child = m.addFrom(id, { title: '画面\nの修正' });
  const set = (x: object) => m.update(b => ({ ...b, sessions: { ...b.sessions, [child]: { ...b.sessions[child]!, ...x } } }));
  expect((await cctl(['list']).done).out).toBe(`${child}  開始待ち  画面 の修正\n`);
  set({ status: 'done', seen: false });
  expect((await cctl(['list']).done).out).toBe(`${child}  完了（利用者が未確認）  画面 の修正\n`);
  expect(await cctl(['close', child]).done).toMatchObject({ code: 1, out: '', err: expect.stringContaining('まだ確認していません') });
  set({ seen: true });
  expect(await cctl(['close', child]).done).toMatchObject({ code: 0, out: expect.stringContaining('閉じました') });
  expect(m.board.sessions[child]).toBeUndefined();
  expect(await cctl(['close']).done).toMatchObject({ code: 1, err: expect.stringContaining('ID を指定してください') });
});
