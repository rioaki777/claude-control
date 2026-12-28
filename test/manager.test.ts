import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { addRepo } from '../src/server/board.ts';
import { OVERVIEW_REQUEST } from '../src/server/launch.ts';
import { Manager } from '../src/server/manager.ts';
import type { HookInput } from '../src/server/status.ts';

let m: Manager, repo: string, home: string;
const sig = () => new AbortController().signal;
const make = () => new Manager({ home, url: '', claude: [process.execPath, path.resolve('test/fake-claude.mjs')] });
const until = (f: () => unknown) => vi.waitFor(() => { if (!f()) throw new Error('まだ'); }, { timeout: 8000, interval: 20 });
const s = (id: string) => m.board.sessions[id]!;
const hook = (name: string, rest: Partial<HookInput> = {}): HookInput => ({ hook_event_name: name, session_id: 'c', ...rest });
const ask = (...q: string[]) => hook('PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: q.map(question => ({ question, options: [{ label: 'A' }] })) } });
const perm = (command: string, rest = {}) => hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command }, ...rest });

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'cctl-m-'));
  m = make();
  m.update(b => { const r = addRepo(b, { path: home, name: 'shop' }); repo = r.id; return r.board; });
});
afterEach(() => m.shutdown());

/** 端末を起動せずに、盤面だけにセッションを置く */
const card = (init = {}) => m.place(repo, { title: '検索', purpose: '速くする', ...init });

test('回答すると保留中の hook が結果を返し、作業中に戻る', async () => {
  const id = card(), sounds: string[] = [];
  m.on('sound', (_, x) => sounds.push(x));
  const p = m.hook(id, ask('色は？'), sig());
  expect(s(id)).toMatchObject({ status: 'question', decisions: [{ kind: 'question' }] });
  expect(() => m.answer(id, s(id).decisions[0]!.id, { kind: 'question', answers: {} })).toThrow('すべての項目に答えてください');
  m.answer(id, s(id).decisions[0]!.id, { kind: 'question', answers: { '色は？': ['A'] } });
  expect(await p).toMatchObject({ hookSpecificOutput: { updatedInput: { answers: { '色は？': 'A' } } } });
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
  expect(sounds).toEqual(['attention']);
});

test('回答済みの項目にもう一度答えると、理由を付けて拒否する', async () => {
  const id = card(), p = m.hook(id, perm('ls'), sig()), d = s(id).decisions[0]!.id;
  m.answer(id, d, { kind: 'permission', allow: true });
  await p;
  expect(() => m.answer(id, d, { kind: 'permission', allow: true })).toThrow('この項目はすでに回答済みです');
});

test('ターミナルで答えるときは null を返し、回答されるまで質問待ちのまま', async () => {
  const id = card(), h = ask('色は？'), p = m.hook(id, h, sig());
  m.answer(id, s(id).decisions[0]!.id, { kind: 'terminal' });
  expect(await p).toBeNull();
  expect(s(id)).toMatchObject({ status: 'question', decisions: [{ released: true }] });
  await m.hook(id, { ...h, hook_event_name: 'PostToolUse' }, sig());
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
});

test('端末に任せた項目は、hook の接続が切れても、ほかの項目に答えても、待ちのまま残る', async () => {
  const id = card(), c = new AbortController(), a = m.hook(id, perm('ls', { agent_id: 'x' }), c.signal), b = m.hook(id, perm('pwd', { agent_id: 'y' }), sig());
  const [first, second] = s(id).decisions;
  m.answer(id, first!.id, { kind: 'terminal' });
  await a;
  c.abort();
  m.answer(id, second!.id, { kind: 'permission', allow: true });
  await b;
  expect(s(id)).toMatchObject({ status: 'permission', decisions: [{ detail: 'ls', released: true }] });
  await m.hook(id, { ...perm('ls'), hook_event_name: 'PostToolUse', agent_id: 'x' }, sig());
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
});

test('端末に任せた項目を断られ、同じ agent が別のツールに進むと消える', async () => {
  const id = card(), a = m.hook(id, perm('ls', { agent_id: 'x' }), sig());
  m.answer(id, s(id).decisions[0]!.id, { kind: 'terminal' });
  await a;
  await m.hook(id, hook('PostToolUse', { tool_name: 'Read', agent_id: 'y' }), sig());
  expect(s(id).status).toBe('permission');
  await m.hook(id, hook('PostToolUse', { tool_name: 'Read', agent_id: 'x' }), sig());
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
});

test('端末で許可したコマンドが失敗しても、判断項目が消える', async () => {
  const id = card(), p = m.hook(id, perm('npm test'), sig());
  await m.hook(id, { ...perm('npm test'), hook_event_name: 'PostToolUseFailure', error: 'Exit code 1' }, sig());
  expect(await p).toBeNull();
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
});

test('計画を端末で断られると、次の作業で消え、出し直した計画だけが残る', async () => {
  const id = card(), plan = (x: string) => hook('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: x } });
  await m.hook(id, plan('1'), sig());
  await m.hook(id, plan('2'), sig());
  expect(s(id).decisions).toMatchObject([{ plan: '2' }]);
  await m.hook(id, hook('PostToolUse', { tool_name: 'Write' }), sig());
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
});

test('hook の接続が切れると判断項目が消える', async () => {
  const id = card(), c = new AbortController(), p = m.hook(id, ask('色は？'), c.signal);
  c.abort();
  expect(await p).toBeNull();
  expect(s(id).decisions).toEqual([]);
});

test('Esc で中断すると判断項目が消え、返答待ちになる', async () => {
  const id = card(), p = m.hook(id, ask('色は？'), sig());
  await m.hook(id, hook('Interrupt'), sig());
  expect(await p).toBeNull();
  expect(s(id)).toMatchObject({ status: 'reply', decisions: [] });
});

test('端末で許可した項目だけが消える', async () => {
  const id = card(), a = m.hook(id, perm('ls', { agent_id: 'x' }), sig()), b = m.hook(id, perm('pwd', { agent_id: 'y' }), sig());
  expect(s(id).decisions).toHaveLength(2);
  await m.hook(id, { ...perm('ls'), hook_event_name: 'PostToolUse', agent_id: 'x' }, sig());
  expect(await a).toBeNull();
  expect(s(id)).toMatchObject({ status: 'permission', decisions: [{ detail: 'pwd' }] });
  m.answer(id, s(id).decisions[0]!.id, { kind: 'permission', allow: false });
  expect(await b).toMatchObject({ hookSpecificOutput: { decision: { behavior: 'deny' } } });
});

test('計画の承認は保留せずに表示し、承認されると消える', async () => {
  const id = card(), plan = hook('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: 'x' } });
  expect(await m.hook(id, plan, sig())).toBeNull();
  expect(s(id)).toMatchObject({ status: 'permission', decisions: [{ kind: 'plan' }] });
  await m.hook(id, hook('PostToolUse', { tool_name: 'ExitPlanMode', tool_input: { plan: 'x', approved: true } }), sig());
  expect(s(id)).toMatchObject({ status: 'working', decisions: [] });
});

test('サブエージェントが動いている間は、親の番が終わっても許可の項目を残す', async () => {
  const id = card(), p = m.hook(id, perm('ls', { agent_id: 'x' }), sig());
  const running = { background_tasks: [{ type: 'subagent', status: 'running' }] };
  await m.hook(id, hook('Stop', running), sig());
  await m.hook(id, hook('UserPromptSubmit', { prompt: '<agent-message from="y">' }), sig());
  expect(s(id)).toMatchObject({ status: 'permission', decisions: [{ detail: 'ls' }] });
  m.answer(id, s(id).decisions[0]!.id, { kind: 'permission', allow: true });
  await p;
});

test('最初の指示で概要がなければ登録を1回だけ頼み、/clear のあとにもう一度頼む', async () => {
  const id = card({ purpose: '' }), submit = hook('UserPromptSubmit', { prompt: 'x' });
  const first = await m.hook(id, submit, sig());
  expect(first).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: OVERVIEW_REQUEST } });
  expect(await m.hook(id, submit, sig())).toBeNull();
  m.setOverview(id, '目的', '背景');
  await m.hook(id, hook('SessionStart', { source: 'clear' }), sig());
  expect(s(id).purpose).toBe('');
  expect(await m.hook(id, submit, sig())).toEqual(first);
});

test('目的が渡されていれば頼まない', async () =>
  expect(await m.hook(card(), hook('UserPromptSubmit', { prompt: 'x' }), sig())).toBeNull());

test('残りを登録すると返答待ちになり、次の指示で残りを伝え、空にすると完了になる', async () => {
  const id = card(), submit = hook('UserPromptSubmit', { prompt: 'x' });
  m.setRemaining(id, ['画面の確認', ' ', '計測']);
  await m.hook(id, hook('Stop'), sig());
  expect(s(id)).toMatchObject({ status: 'reply', tasks: [{ subject: '画面の確認', status: 'pending' }, { subject: '計測', status: 'pending' }] });
  const context = (await m.hook(id, submit, sig()) as any).hookSpecificOutput.additionalContext as string;
  expect(context).toContain('画面の確認、計測');
  expect(context).toContain('cctl remaining');
  m.setRemaining(id, []);
  await m.hook(id, hook('Stop'), sig());
  expect(s(id)).toMatchObject({ status: 'done', tasks: [] });
  expect(await m.hook(id, submit, sig())).toBeNull();
});

test('追加したものは呼び出し元の隣に、頼んだ順で並ぶ。層の指定もできる', () => {
  const p = card(), other = card();
  const a = m.addFrom(p, { title: 'a' }), b = m.addFrom(p, { title: 'b' }), c = m.addFrom(p, { title: 'c', layer: ['検索', '画面'] });
  const r = m.board.repos[0]!;
  expect(r.sessionIds).toEqual([p, a, b, other]);
  expect(r.layers[0]!.layers[0]).toMatchObject({ name: '画面', sessionIds: [c] });
  expect(() => m.addFrom(a, { title: 'x' })).toThrow('追加されたセッションからは追加できません');
});

test('追加の上限は、完了と閉じたものを除いて数える', async () => {
  const p = card();
  m.update(b => ({ ...b, settings: { ...b.settings, addLimit: 2 } }));
  const a = m.addFrom(p, { title: 'a' }), b = m.addFrom(p, { title: 'b' });
  expect(() => m.addFrom(p, { title: 'c' })).toThrow('同時に追加できるのは2件までです');
  await m.hook(a, hook('Stop'), sig());
  m.addFrom(p, { title: 'c' });
  expect(() => m.addFrom(p, { title: 'd' })).toThrow('2件まで');
  await m.close(b);
  m.addFrom(p, { title: 'd' });
});

test('claude が終了するとエラーになり、開くと会話を再開する', async () => {
  const id = m.create(repo, { title: 't' });
  await m.hook(id, hook('UserPromptSubmit', { session_id: 'c9', prompt: 'x' }), sig());
  let out = '';
  m.terminal(id)!.attach(x => { out += x; }, x => { out += x; });
  await until(() => out.includes('FAKE --session-id'));
  m.terminal(id)!.write('exit 1\r');
  await until(() => s(id).status === 'error');
  expect(m.terminal(id)).toBeUndefined();
  m.open(id);
  expect(s(id)).toMatchObject({ status: 'idle', seen: true });
  out = '';
  m.terminal(id)!.attach(x => { out += x; }, x => { out += x; });
  await until(() => out.includes('FAKE --resume c9'));
});

test('再開する会話が見つからなければ、次に開くと新しい会話で始める', async () => {
  const id = card();
  m.update(b => ({ ...b, sessions: { ...b.sessions, [id]: { ...s(id), claudeSessionId: 'missing', hasConversation: true } } }));
  m.open(id);
  await until(() => s(id).status === 'error');
  expect(s(id)).toMatchObject({ hasConversation: false, purpose: '速くする' });
  expect(s(id).claudeSessionId).not.toBe('missing');
});

test('会話の中に同じ文が出ただけでは、会話の対応を捨てない', async () => {
  const id = card();
  m.update(b => ({ ...b, sessions: { ...b.sessions, [id]: { ...s(id), claudeSessionId: 'c9', hasConversation: true } } }));
  m.open(id);
  await until(() => m.terminal(id)!.text().includes('FAKE --resume c9'));
  await m.hook(id, hook('SessionStart', { source: 'resume', session_id: 'c9' }), sig());
  m.terminal(id)!.write('No conversation found\r');
  await until(() => m.terminal(id)!.text().includes('No conversation found'));
  m.terminal(id)!.write('exit 1\r');
  await until(() => s(id).status === 'error');
  expect(s(id)).toMatchObject({ claudeSessionId: 'c9', hasConversation: true });
});

test('指示のないまま起動し直すときは、使用済みの ID を使わない', async () => {
  const id = card();
  await m.hook(id, hook('SessionStart', { source: 'clear', session_id: 'used' }), sig());
  m.open(id);
  await until(() => m.terminal(id)!.text().includes('FAKE --session-id'));
  expect(m.terminal(id)!.text()).not.toContain('used');
});

test('途中から表示しても、出力に重複も欠けもない', async () => {
  const id = m.create(repo, { title: 't' });
  let out = '';
  await until(() => m.terminal(id));
  const t = m.terminal(id)!;
  t.attach(x => { out += x; }, x => { out += x; });
  await until(() => out.includes('FAKE'));
  t.write('one\r');
  let late = '';
  t.attach(x => { late += x; }, x => { late += x; });
  t.write('two\r');
  await until(() => late.includes('two'));
  expect(late.split('one').length - 1).toBe(1);
  expect(late.split('two').length - 1).toBe(1);
});

test('閉じると子プロセスが残らない', async () => {
  const id = m.create(repo, { title: 't' }), pid = m.terminal(id)!.pid;
  expect(() => process.kill(pid, 0)).not.toThrow();
  await m.close(id);
  expect(m.board.sessions[id]).toBeUndefined();
  await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
});

test('作り直しても、保存した盤面から戻る', async () => {
  const id = card();
  await m.shutdown();
  m = make();
  expect(s(id)).toMatchObject({ title: '検索', purpose: '速くする', status: 'stopped' });
});

test('agent が追加したセッションは、開いても動かず、開始すると最初の指示で動く', async () => {
  const sounds: string[] = [];
  m.on('sound', (id, x) => sounds.push(`${id} ${x}`));
  const p = card(), a = m.addFrom(p, { title: 'a', purpose: 'p', prompt: '始めて' }), b = m.addFrom(p, { title: 'b', purpose: 'p' });
  expect(sounds).toEqual([`${a} attention`, `${b} attention`]);
  m.open(a);
  expect(s(a)).toMatchObject({ status: 'waiting', prompt: '始めて' });
  expect(m.terminal(a)).toBeUndefined();
  m.start([a, b]);
  expect(s(a)).not.toHaveProperty('prompt');
  expect([m.terminal(a), m.terminal(b)]).not.toContain(undefined);
  expect(() => m.start([a])).toThrow('すでに開始');
});

test('開始待ちは再起動しても残り、破棄すると消える', async () => {
  const a = m.addFrom(card(), { title: 'a', prompt: '始めて' });
  await m.shutdown();
  m = make();
  expect(s(a)).toMatchObject({ status: 'waiting', prompt: '始めて' });
  await m.close(a);
  expect(m.board.sessions[a]).toBeUndefined();
});

/** 完了まで進めたセッションを、利用者が確認した状態にする */
const finish = async (id: string, seen = true) => {
  await m.hook(id, hook('UserPromptSubmit', { prompt: 'x' }), sig());
  await m.hook(id, hook('Stop'), sig());
  if (seen) m.update(b => ({ ...b, sessions: { ...b.sessions, [id]: { ...s(id), seen: true } } }));
};

test('自分が追加し、利用者が確認した完了だけを閉じられる', async () => {
  const p = card(), q = card(), a = m.addFrom(p, { title: 'a' }), b = m.addFrom(p, { title: 'b' }), other = m.addFrom(q, { title: 'other' });
  await finish(a); await finish(other); await finish(p);
  expect(m.listFrom(p)).toHaveLength(2);
  expect(m.listFrom(p)).toEqual(expect.arrayContaining([{ id: a, title: 'a', status: 'done', seen: true }, { id: b, title: 'b', status: 'waiting', seen: false }]));
  await expect(m.closeFrom(p, [])).rejects.toThrow('ID を指定してください');
  for (const id of [other, p, 'nothing']) await expect(m.closeFrom(p, [a, id])).rejects.toThrow('このセッションが追加したものではありません');
  await expect(m.closeFrom(p, [a, b])).rejects.toThrow('「b」は完了していません');
  await finish(b, false);
  await expect(m.closeFrom(p, [a, b])).rejects.toThrow('「b」は利用者がまだ確認していません');
  expect([s(a), s(b), s(other)]).not.toContain(undefined);
  expect(await m.closeFrom(p, [a, a])).toEqual(['a']);
  expect(m.board.sessions[a]).toBeUndefined();
});

test('完了は再起動と再開のあとも残り、次の指示で作業中になる', async () => {
  const p = card(), a = m.addFrom(p, { title: 'a' }), b = m.addFrom(p, { title: 'b' });
  await finish(a); await finish(b, false);
  await m.shutdown();
  m = make();
  expect(await m.closeFrom(p, [a])).toEqual(['a']);
  m.open(b);
  await until(() => m.terminal(b)!.text().includes('FAKE --resume c'));
  await m.hook(b, hook('SessionStart', { source: 'resume' }), sig());
  expect(s(b)).toMatchObject({ status: 'done', seen: true });
  await m.hook(b, hook('UserPromptSubmit', { prompt: 'x' }), sig());
  await expect(m.closeFrom(p, [b])).rejects.toThrow('完了していません');
});
