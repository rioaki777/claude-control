import type { Answer, Decision, QuestionItem } from '../shared/types.ts';
import type { HookInput } from './status.ts';

interface RawQuestion { question: string; header?: string; multiSelect?: boolean; options?: { label: string; description?: string }[] }

const LABELS = { 前提: 'premise', 判断: 'ask', 推奨の理由: 'reason' } as const;

/** 「前提: 」「判断: 」「推奨の理由: 」で始まる行で分ける。どれにも入らない文は ask に残す */
function split(text: string): { premise: string; ask: string; reason: string } {
  const parts = { premise: [] as string[], ask: [] as string[], reason: [] as string[] };
  let to: keyof typeof parts = 'ask';
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(前提|判断|推奨の理由)\s*[:：]\s*(.*)$/.exec(line);
    if (m) to = LABELS[m[1] as keyof typeof LABELS];
    parts[to].push(m ? m[2]! : line);
  }
  return { premise: parts.premise.join('\n').trim(), ask: parts.ask.join('\n').trim(), reason: parts.reason.join('\n').trim() };
}

function toItem(q: RawQuestion, all: RawQuestion[]): QuestionItem {
  const s = split(q.question), header = q.header ?? '';
  return {
    key: q.question, header, premise: s.premise, ask: s.ask || header, reason: s.reason,
    options: (q.options ?? []).map(o => ({ label: o.label, description: o.description ?? '', recommended: /[（(]\s*(推奨|recommended)\s*[)）]/i.test(o.label) })),
    multiSelect: q.multiSelect ?? false,
    // 回答は質問の文で対応づけるため、同じ文が2つあると区別できない
    answerable: all.filter(x => x.question === q.question).length === 1,
  };
}

export function parseDecision(id: string, h: HookInput): Decision | null {
  if (h.hook_event_name === 'PreToolUse' && h.tool_name === 'AskUserQuestion') {
    const all = (h.tool_input?.questions ?? []) as RawQuestion[];
    return { id, kind: 'question', items: all.map(q => toItem(q, all)) };
  }
  if (h.hook_event_name !== 'PermissionRequest' || h.tool_name === 'AskUserQuestion') return null;
  if (h.tool_name === 'ExitPlanMode') return { id, kind: 'plan', plan: String(h.tool_input?.plan ?? '') };
  const command = h.tool_input?.command;
  return { id, kind: 'permission', tool: h.tool_name ?? '', detail: typeof command === 'string' ? command : JSON.stringify(h.tool_input ?? {}, null, 2) };
}

/** hook の標準出力に書く JSON。null は「何も決めない」 */
export function buildOutput(h: HookInput, a: Answer): object | null {
  if (a.kind === 'terminal') return null;
  if (a.kind === 'permission')
    return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: a.allow ? { behavior: 'allow' } : { behavior: 'deny', message: '利用者が許可しませんでした' } } };
  const questions = h.tool_input.questions as RawQuestion[];
  const answers = Object.fromEntries(questions.map(q => {
    const v = a.answers[q.question] ?? [];
    return [q.question, q.multiSelect ? v : (v[0] ?? '')];
  }));
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...h.tool_input, answers } } };
}
