import { expect, test } from 'vitest';
import { buildOutput, parseDecision } from '../src/server/decisions.ts';
import type { HookInput } from '../src/server/status.ts';

const q = '前提: 注文が仮登録で残る\n在庫も確保される\n判断: 残すか取り消すか\n推奨の理由: 再試行できるため';
const ask = (questions: object[]): HookInput => ({ hook_event_name: 'PreToolUse', session_id: 'c', tool_name: 'AskUserQuestion', tool_input: { questions } });
const question = (text: string, rest: object = {}) =>
  ({ question: text, header: '注文', multiSelect: false, options: [{ label: '残す（推奨）', description: '30分だけ' }, { label: '取り消す', description: '' }], ...rest });
const perm = (tool_name: string, tool_input: object): HookInput => ({ hook_event_name: 'PermissionRequest', session_id: 'c', tool_name, tool_input });
const items = (h: HookInput) => { const d = parseDecision('d', h); if (d?.kind !== 'question') throw new Error('質問ではない'); return d.items; };

test('前提、判断、理由に分ける。前提は複数行でもよい', () =>
  expect(items(ask([question(q)]))[0]).toMatchObject({ key: q, header: '注文', premise: '注文が仮登録で残る\n在庫も確保される', ask: '残すか取り消すか', reason: '再試行できるため', answerable: true }));

test('決まった形でない質問は全文を ask に入れる', () =>
  expect(items(ask([question('どちらにしますか？')]))[0]).toMatchObject({ premise: '', ask: 'どちらにしますか？', reason: '' }));

test('全角のコロンでも、一部の行が欠けていても、書かれた内容を落とさない', () => {
  expect(items(ask([question('前提：A\n判断：B')]))[0]).toMatchObject({ premise: 'A', ask: 'B', reason: '' });
  expect(items(ask([question('まず確認です。\n前提: A')]))[0]).toMatchObject({ premise: 'A', ask: 'まず確認です。' });
  expect(items(ask([question('前提: A')]))[0]).toMatchObject({ premise: 'A', ask: '注文' });
});

test('「（推奨）」と (Recommended) を見分け、label は変えない', () => {
  const o = items(ask([question(q, { options: [{ label: '残す（推奨）', description: '' }, { label: 'Keep (Recommended)' }, { label: '取り消す' }] })]))[0]!.options;
  expect(o).toEqual([{ label: '残す（推奨）', description: '', recommended: true }, { label: 'Keep (Recommended)', description: '', recommended: true }, { label: '取り消す', description: '', recommended: false }]);
});

test('同じ文の質問が2つあると画面では答えられない', () =>
  expect(items(ask([question('A'), question('A'), question('B')])).map(i => i.answerable)).toEqual([false, false, true]));

test('質問への回答。1つ選ぶ場合は文字列、複数選択は配列で返し、元の入力を残す', () => {
  const h = ask([question(q), question('買う物は？', { multiSelect: true })]);
  expect(buildOutput(h, { kind: 'question', answers: { [q]: ['残す（推奨）'], '買う物は？': ['牛乳', '自由に書いた答え'] } })).toEqual({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'allow',
      updatedInput: { ...h.tool_input, answers: { [q]: '残す（推奨）', '買う物は？': ['牛乳', '自由に書いた答え'] } },
    },
  });
});

test('許可する、許可しない', () => {
  const h = perm('Bash', { command: 'npm test' });
  expect(buildOutput(h, { kind: 'permission', allow: true })).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  expect(buildOutput(h, { kind: 'permission', allow: false })).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: '利用者が許可しませんでした' } } });
});

test('ターミナルで答えるときは null', () => expect(buildOutput(ask([question(q)]), { kind: 'terminal' })).toBeNull());

test('許可の内容。Bash は command、ほかは入力の JSON', () => {
  expect(parseDecision('d', perm('Bash', { command: 'npm test' }))).toEqual({ id: 'd', kind: 'permission', tool: 'Bash', detail: 'npm test' });
  expect(parseDecision('d', perm('Bash', { command: 'npm test', dangerouslyDisableSandbox: true }))).toMatchObject({ detail: 'npm test\n\nほかの指定:\n{\n  "dangerouslyDisableSandbox": true\n}' });
  expect(parseDecision('d', perm('Write', { file_path: 'a.txt' }))).toMatchObject({ tool: 'Write', detail: '{\n  "file_path": "a.txt"\n}' });
});

test('計画の承認は plan にし、質問の許可は二重に出さない。ほかの hook は対象外', () => {
  expect(parseDecision('d', perm('ExitPlanMode', { plan: '1行足す' }))).toEqual({ id: 'd', kind: 'plan', plan: '1行足す' });
  expect(parseDecision('d', perm('AskUserQuestion', { questions: [] }))).toBeNull();
  expect(parseDecision('d', { hook_event_name: 'Stop', session_id: 'c' })).toBeNull();
});

test('文字列でない値が届いても、表示できる文字列にする', () => {
  const [i] = items(ask([{ question: { a: 1 }, header: ['x'], options: [{ label: { b: 1 }, description: 2 }] }]));
  for (const v of [i!.key, i!.header, i!.ask, i!.options[0]!.label, i!.options[0]!.description]) expect(typeof v).toBe('string');
  expect(parseDecision('d', { ...perm('x', {}), tool_name: { a: 1 } as never })).toMatchObject({ tool: '[object Object]' });
});
