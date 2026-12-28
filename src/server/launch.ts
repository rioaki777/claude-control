import path from 'node:path';
import type { Session } from '../shared/types.ts';

export const SYSTEM_PROMPT = `セッション管理アプリの中で動いています。
- 人の判断が必要なときは、文章で尋ねずに AskUserQuestion を使う。question は「前提: 」「判断: 」「推奨の理由: 」で始まる3行で書き、推奨する選択肢を先頭に置いて label の末尾に「（推奨）」を付ける。
- 頼まれた作業を残して終えるときだけ、終える前に \`cctl remaining "残り1" "残り2"\` を実行する。残りがなければ実行しない。
- 別のセッションに分けるよう指示されたときは、\`cctl add --title <題> --purpose <目的> --background <背景> --prompt <最初の指示>\` を1件ずつ、ほかのコマンドと組み合わせずに実行する。置く層は \`--layer 親/子\` で指定できる。
- 追加したセッションを閉じるよう指示されたときだけ、\`cctl list\` で ID と状態を確かめ、\`cctl close <ID>…\` を単独で実行する。`;

export const OVERVIEW_REQUEST =
  'このタスクの目的と、背景・前提を、それぞれ100文字以内で `cctl overview --purpose <目的> --background <背景・前提>` を使って登録してください。手順を増やさないよう、最初に使うほかのツールと同じ応答の中で並べて実行し、登録したことは報告しないでください。';

export const remainingNote = (left: string[]) =>
  `このセッションには、前回の残りとして「${left.join('、')}」が登録されています。残りが変わったら、終える前に \`cctl remaining "残り1"\`（なくなれば \`cctl remaining --none\`）で更新してください。`;

/** 親の claude と端末から引き継ぐと、入れ子の実行や別の端末と見なされるもの */
const DROP = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_PLUGIN_DATA|AI_AGENT|TERM_PROGRAM.*|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SESSION_.*|CHILD_.*|BRIDGE_.*|MESSAGING_.*|STARTER_.*))$/;
const TASK_TOOLS = 'TaskCreate|TaskUpdate|TodoWrite';
const DAY = 86400;

export interface LaunchOptions { url: string; token: string; hookCommand: string; main: string; bin: string; prompt?: string }

export function buildLaunch(s: Session, o: LaunchOptions, base: NodeJS.ProcessEnv = process.env): { args: string[]; env: Record<string, string> } {
  const run = (extra: object = {}) => [{ type: 'command', command: o.hookCommand, ...extra }];
  const always = [{ hooks: run() }];
  const settings = {
    // ほかのセッションから届いたメッセージで、作業を始めさせない
    crossSessionInbound: 'refuse',
    hooks: {
      SessionStart: always, UserPromptSubmit: always, Stop: always, StopFailure: always, Interrupt: always,
      PreToolUse: [{ matcher: 'AskUserQuestion', hooks: run({ timeout: DAY }) }],
      PermissionRequest: [{ hooks: run({ timeout: DAY }) }],
      PostToolUse: [
        { matcher: TASK_TOOLS, hooks: run() },
        // 端末で回答されたことを知るため。作業を待たせないよう async にする
        { matcher: `^(?!(?:${TASK_TOOLS})$).*$`, hooks: run({ async: true }) },
      ],
      PostToolUseFailure: [{ hooks: run({ async: true }) }],
    },
    permissions: { allow: ['Bash(cctl overview:*)', 'Bash(cctl add:*)', 'Bash(cctl remaining:*)', 'Bash(cctl list:*)', 'Bash(cctl close:*)'] },
  };
  const args = [
    s.hasConversation ? '--resume' : '--session-id', s.claudeSessionId,
    '--settings', JSON.stringify(settings),
    '--append-system-prompt', SYSTEM_PROMPT,
    ...(o.prompt?.trim() ? ['--', o.prompt] : []),
  ];

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !DROP.test(k)) env[k] = v;
  const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = o.bin + path.delimiter + (env[pathKey] ?? '');
  Object.assign(env, {
    TERM: 'xterm-256color', COLORTERM: 'truecolor',
    CCTL_URL: o.url, CCTL_TOKEN: o.token, CCTL_NODE: process.execPath, CCTL_MAIN: o.main,
  });
  return { args, env };
}
