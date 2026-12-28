import path from 'node:path';
import { expect, test } from 'vitest';
import { buildLaunch, OVERVIEW_REQUEST, SYSTEM_PROMPT } from '../src/server/launch.ts';
import type { Session } from '../src/shared/types.ts';

const s: Session = {
  id: 's', title: '検索', purpose: '', background: '', parentId: null, claudeSessionId: 'c1', hasConversation: false,
  overviewRequested: false, tasks: null, status: 'idle', seen: true, decisions: [],
};
const o = { url: 'http://127.0.0.1:1', token: 'tok', hookCommand: 'cctl hook', main: '/app/main.js', bin: '/app/bin' };
const after = (args: string[], name: string) => args[args.indexOf(name) + 1]!;
const settings = JSON.parse(after(buildLaunch(s, o).args, '--settings'));

test('初回は --session-id、会話があれば --resume', () => {
  expect(after(buildLaunch(s, o).args, '--session-id')).toBe('c1');
  const again = buildLaunch({ ...s, hasConversation: true }, o).args;
  expect(after(again, '--resume')).toBe('c1');
  expect(again).not.toContain('--session-id');
});

test('最初の指示は -- のあとに渡す', () => {
  expect(buildLaunch(s, { ...o, prompt: '- 始めて' }).args.slice(-2)).toEqual(['--', '- 始めて']);
  expect(buildLaunch(s, o).args).not.toContain('--');
});

test('システムプロンプトは600文字以内で、概要の登録は含めない', () => {
  expect(after(buildLaunch(s, o).args, '--append-system-prompt')).toBe(SYSTEM_PROMPT);
  expect([...SYSTEM_PROMPT].length).toBeLessThanOrEqual(600);
  expect(SYSTEM_PROMPT).not.toContain('cctl overview');
  expect(OVERVIEW_REQUEST).toContain('cctl overview --purpose');
});

test('質問と許可の hook は86400秒待つ', () => {
  const timeouts = ['PreToolUse', 'PermissionRequest'].map(e => settings.hooks[e][0].hooks[0].timeout);
  expect(timeouts).toEqual([86400, 86400]);
  expect(settings.hooks.PreToolUse[0].matcher).toBe('AskUserQuestion');
});

test('ほかのセッションからのメッセージを受け取らない', () => expect(settings.crossSessionInbound).toBe('refuse'));

test('失敗したツールも待たせずに知らせる', () =>
  expect(settings.hooks.PostToolUseFailure).toMatchObject([{ hooks: [{ async: true }] }]));

test('PostToolUse は、どのツールでもちょうど1つの hook に当たる', () => {
  const groups = settings.hooks.PostToolUse as { matcher: string; hooks: { async?: boolean }[] }[];
  const hit = (tool: string) => groups.filter(g => new RegExp(`^(?:${g.matcher})$`).test(tool)).map(g => g.hooks[0]!.async ?? false);
  expect(hit('TaskCreate')).toEqual([false]);
  expect(hit('TaskUpdate')).toEqual([false]);
  expect(hit('TodoWrite')).toEqual([false]);
  expect(hit('Bash')).toEqual([true]);
  expect(hit('mcp__x__TaskCreate')).toEqual([true]);
});

test('許可するコマンドは5つだけ', () =>
  expect(settings.permissions).toEqual({ allow: ['Bash(cctl overview:*)', 'Bash(cctl add:*)', 'Bash(cctl remaining:*)', 'Bash(cctl list:*)', 'Bash(cctl close:*)'] }));

test('環境変数。親の claude と端末の情報を引き継がず、利用者の設定は残す', () => {
  const { env } = buildLaunch(s, o, { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', TERM_PROGRAM: 'iTerm.app', CLAUDE_CODE_USE_BEDROCK: '1', Path: '/usr/bin' });
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'TERM_PROGRAM']) expect(env).not.toHaveProperty(k);
  expect(env).not.toHaveProperty('CLAUDE_CODE_ENABLE_TODO_TOOLS');
  expect(env).toMatchObject({
    CLAUDE_CODE_USE_BEDROCK: '1', CCTL_URL: o.url, CCTL_TOKEN: 'tok', CCTL_MAIN: o.main, CCTL_NODE: process.execPath,
    TERM: 'xterm-256color', Path: `/app/bin${path.delimiter}/usr/bin`,
  });
});
