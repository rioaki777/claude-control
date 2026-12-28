import { expect, test } from 'vitest';
import { applyDecisions, applyExit, applyHook, needsAttention, remaining, type HookInput } from '../src/server/status.ts';
import type { Decision, Session, TaskItem } from '../src/shared/types.ts';

const base: Session = {
  id: 's', title: 't', purpose: '目的', background: '背景', parentId: null, claudeSessionId: 'c1', hasConversation: true,
  overviewRequested: true, tasks: null, status: 'working', seen: true, decisions: [],
};
const hook = (hook_event_name: string, rest: Partial<HookInput> = {}): HookInput => ({ hook_event_name, session_id: 'c1', ...rest });
const task = (status: TaskItem['status'], id = '1'): TaskItem => ({ id, subject: `作業${id}`, status });
const perm = (id: string): Decision => ({ id, kind: 'permission', tool: 'Bash', detail: id });
const ask: Decision = { id: 'q', kind: 'question', items: [] };
const stop = hook('Stop', { background_tasks: [] });

test.each([
  ['残りがある', [task('completed'), task('pending', '2')], 'reply', 'attention'],
  ['すべて完了', [task('completed')], 'done', 'done'],
  ['一覧がない', null, 'done', 'done'],
] as const)('Stop: %s', (_, tasks, status, sound) => {
  const e = applyHook({ ...base, tasks: tasks && [...tasks] }, stop);
  expect(e.session).toMatchObject({ status, seen: false });
  expect(e.sound).toBe(sound);
});

test('Interrupt は返答待ちにし、判断項目を消し、音を鳴らさない', () => {
  const e = applyHook({ ...base, status: 'question', decisions: [ask] }, hook('Interrupt'));
  expect(e).toMatchObject({ session: { status: 'reply', decisions: [] }, sound: null });
});

test('StopFailure はエラー', () => expect(applyHook(base, hook('StopFailure'))).toMatchObject({ session: { status: 'error' }, sound: 'attention' }));

test('サブエージェントの通知では状態もタスク一覧も変わらない', () => {
  for (const h of [stop, hook('SubagentStop'), hook('PostToolUse', { tool_name: 'TaskCreate', tool_response: { task: { id: '9', subject: 'x' } } })])
    expect(applyHook(base, { ...h, agent_id: 'x', session_id: 'other' })).toEqual({ session: base, sound: null });
});

test('動作中のサブエージェントがある Stop は作業中のまま', () => {
  const bg = (type: string, status = 'running') => hook('Stop', { background_tasks: [{ id: '1', type, status }] });
  expect(applyHook(base, bg('subagent')).session.status).toBe('working');
  expect(applyHook(base, bg('subagent', 'completed')).session.status).toBe('done');
  expect(applyHook(base, bg('shell')).session.status).toBe('done');
});

test('許可が2件あり1件だけ減っても許可待ち。なくなれば作業中', () => {
  const two = applyDecisions(base, [perm('1'), perm('2')]);
  expect(two).toMatchObject({ session: { status: 'permission' }, sound: 'attention' });
  const one = applyDecisions(two.session, [perm('2')]);
  expect(one).toMatchObject({ session: { status: 'permission' }, sound: null });
  expect(applyDecisions(one.session, [])).toMatchObject({ session: { status: 'working', decisions: [] }, sound: null });
});

test('質問と許可が両方あれば質問待ち。計画の承認は許可待ち', () => {
  expect(applyDecisions(base, [perm('1'), ask]).session.status).toBe('question');
  expect(applyDecisions(base, [{ id: 'p', kind: 'plan', plan: 'x' }]).session.status).toBe('permission');
});

test('判断項目が残っている間は PostToolUse で作業中に戻らない', () => {
  const s = applyDecisions(base, [perm('1')]).session;
  expect(applyHook(s, hook('PostToolUse', { tool_name: 'Read' })).session.status).toBe('permission');
});

test('作業を終えたあとに遅れて届いた PostToolUse では作業中に戻らない', () => {
  const s = applyHook(base, stop).session;
  expect(applyHook(s, hook('PostToolUse', { tool_name: 'Read' })).session.status).toBe('done');
});

test('指示を受けると作業中になり、会話があることを記録する', () => {
  const e = applyHook({ ...base, status: 'idle', hasConversation: false }, hook('UserPromptSubmit'));
  expect(e.session).toMatchObject({ status: 'working', hasConversation: true });
});

test('/clear で概要とタスク一覧を戻し、新しい会話の ID を覚える', () => {
  const e = applyHook({ ...base, tasks: [task('pending')], status: 'reply' }, hook('SessionStart', { source: 'clear', session_id: 'c2' }));
  expect(e.session).toMatchObject({ purpose: '', background: '', tasks: null, overviewRequested: false, claudeSessionId: 'c2', hasConversation: false, status: 'idle' });
});

test('起動と再開では概要を残し、開始待ちになる', () => {
  for (const source of ['startup', 'resume'])
    expect(applyHook({ ...base, status: 'stopped' }, hook('SessionStart', { source })).session).toMatchObject({ purpose: '目的', status: 'idle', hasConversation: true });
});

test('作業中の自動圧縮では状態を変えない', () =>
  expect(applyHook(base, hook('SessionStart', { source: 'compact' })).session).toMatchObject({ status: 'working', purpose: '目的' }));

test('タスク一覧の作成、更新、削除', () => {
  const post = (tool_name: string, tool_input: object, tool_response: object = {}) => hook('PostToolUse', { tool_name, tool_input, tool_response });
  let s = base;
  expect(remaining(s)).toBeNull();
  for (const [id, subject] of [['1', '下調べ'], ['2', '下書き'], ['3', '見直し']])
    s = applyHook(s, post('TaskCreate', { subject }, { task: { id, subject } })).session;
  s = applyHook(s, post('TaskUpdate', { taskId: '1', status: 'completed' })).session;
  s = applyHook(s, post('TaskUpdate', { taskId: '3', status: 'deleted' })).session;
  s = applyHook(s, post('TaskUpdate', { taskId: '2', subject: '清書', status: 'in_progress' })).session;
  expect(remaining(s)).toEqual([{ id: '2', subject: '清書', status: 'in_progress' }]);
  expect(s.tasks).toHaveLength(2);
});

test('TodoWrite は一覧を置き換える', () => {
  const s = applyHook(base, hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [{ content: '計測', status: 'pending' }] } })).session;
  expect(remaining(s)).toEqual([{ id: '0', subject: '計測', status: 'pending' }]);
});

test('claude が終了するとエラー', () => expect(applyExit(base)).toMatchObject({ session: { status: 'error', seen: false, decisions: [] }, sound: 'attention' }));

test('強調するのは止まったセッションだけ。完了は一度開くと強調しない', () => {
  const on = (['question', 'permission', 'reply', 'error'] as const).every(status => needsAttention({ ...base, status, seen: true }));
  const off = (['idle', 'working', 'stopped'] as const).some(status => needsAttention({ ...base, status, seen: false }));
  expect([on, off]).toEqual([true, false]);
  expect(needsAttention({ ...base, status: 'done', seen: false })).toBe(true);
  expect(needsAttention({ ...base, status: 'done', seen: true })).toBe(false);
});

test('会話の ID に使えない文字があれば受け取らない。起動時の引数に混ぜられるため', () => {
  for (const session_id of ['--allowedTools=Bash', '', 'a b', { a: 1 }]) expect(applyHook(base, hook('UserPromptSubmit', { session_id: session_id as never })).session.claudeSessionId).toBe('c1');
  expect(applyHook(base, hook('UserPromptSubmit', { session_id: 'c2-3' })).session.claudeSessionId).toBe('c2-3');
});

test('作業の名前と状態に文字列でない値が届いても、表示できる形にする', () => {
  const todo = applyHook(base, hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [{ content: { a: 1 }, status: { b: 1 } }] } })).session.tasks;
  expect(todo).toEqual([{ id: '0', subject: '[object Object]', status: 'pending' }]);
  const made = applyHook(base, hook('PostToolUse', { tool_name: 'TaskCreate', tool_response: { task: { id: 1, subject: 'x' } } })).session;
  const edit = applyHook(made, hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input: { taskId: '1', subject: { a: 1 }, status: 5 } })).session.tasks;
  expect(edit).toEqual([{ id: '1', subject: '[object Object]', status: 'pending' }]);
});

test('完了した会話を再開しても完了のまま。別の会話に移ると指示待ちになる', () => {
  const done: Session = { ...base, status: 'done' };
  const resume = (session_id: string) => applyHook(done, hook('SessionStart', { source: 'resume', session_id })).session.status;
  expect([resume(done.claudeSessionId), resume('another')]).toEqual(['done', 'idle']);
});
