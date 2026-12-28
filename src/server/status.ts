import { remaining } from '../shared/session.ts';
import type { Decision, Session, Status, TaskItem } from '../shared/types.ts';

export { needsAttention, remaining } from '../shared/session.ts';

/** hook の標準入力。形は docs/findings.md を参照 */
export interface HookInput {
  hook_event_name: string;
  session_id: string;
  agent_id?: string;
  tool_name?: string;
  tool_input?: any;
  tool_response?: any;
  source?: string;
  [k: string]: unknown;
}

export type Sound = 'attention' | 'done';
export interface Effect { session: Session; sound: Sound | null }

const quiet = (session: Session): Effect => ({ session, sound: null });
const halt = (s: Session, status: Status, sound: Sound | null): Effect => ({ session: { ...s, status, seen: false, decisions: [] }, sound });

/** 会話の ID は起動時の引数になる。引数の形をしたものを混ぜさせない */
export const isConversationId = (x: unknown): x is string => typeof x === 'string' && /^\w[\w-]*$/.test(x);
const taskStatus = (x: unknown, or: TaskItem['status']) => (x === 'pending' || x === 'in_progress' || x === 'completed' ? x : or);

export function applyHook(s: Session, h: HookInput): Effect {
  if (h.agent_id) return quiet(s);
  const next: Session = { ...s, claudeSessionId: isConversationId(h.session_id) ? h.session_id : s.claudeSessionId };
  switch (h.hook_event_name) {
    case 'SessionStart':
      if (h.source === 'compact') return quiet(next);
      if (h.source === 'clear')
        Object.assign(next, { purpose: '', background: '', tasks: null, overviewRequested: false, hasConversation: false });
      // 完了した会話を開き直しただけなら、完了のままにする
      return quiet({ ...next, status: s.status === 'done' && h.source === 'resume' && h.session_id === s.claudeSessionId ? 'done' : 'idle', decisions: [] });
    case 'UserPromptSubmit':
      // サブエージェントの報告で始まった番では、ほかのサブエージェントが許可を待っていることがある
      if (s.decisions.length && /^\s*<(agent-message|task-notification)/.test(String(h.prompt ?? ''))) return quiet(next);
      return quiet({ ...next, status: 'working', hasConversation: true, decisions: [] });
    case 'PostToolUse': {
      // 番の終わりより遅れて届くことがあるため、状態は変えない
      return quiet({ ...next, tasks: applyTask(s.tasks, h) });
    }
    case 'Stop': {
      const agents = (h.background_tasks ?? []) as { type?: string; status?: string }[];
      if (agents.some(t => t.type === 'subagent' && t.status === 'running')) return quiet({ ...next, status: s.decisions.length ? s.status : 'working' });
      return remaining(s)?.length ? halt(next, 'reply', 'attention') : halt(next, 'done', 'done');
    }
    case 'StopFailure':
      return halt(next, 'error', 'attention');
    case 'Interrupt':
      return halt(next, 'reply', null);
    default:
      return quiet(next);
  }
}

function applyTask(tasks: TaskItem[] | null, h: HookInput): TaskItem[] | null {
  const input = h.tool_input ?? {};
  if (h.tool_name === 'TaskCreate') {
    const t = h.tool_response?.task;
    return t?.id && !tasks?.some(x => x.id === String(t.id)) ? [...(tasks ?? []), { id: String(t.id), subject: String(t.subject ?? input.subject ?? ''), status: 'pending' }] : tasks;
  }
  if (h.tool_name === 'TaskUpdate') {
    if (h.tool_response?.success === false) return tasks;
    const id = String(input.taskId);
    if (input.status === 'deleted') return (tasks ?? []).filter(t => t.id !== id);
    return (tasks ?? []).map(t => (t.id === id ? { ...t, subject: String(input.subject ?? t.subject), status: taskStatus(input.status, t.status) } : t));
  }
  if (h.tool_name === 'TodoWrite')
    return ((input.todos ?? []) as { content: string; status: TaskItem['status'] }[]).map((t, i) => ({ id: String(i), subject: String(t.content), status: taskStatus(t.status, 'pending') }));
  return tasks;
}

/** 画面で回答を待つ項目が増減したときの状態 */
export function applyDecisions(s: Session, decisions: Decision[]): Effect {
  const status: Status = decisions.some(d => d.kind === 'question') ? 'question' : decisions.length ? 'permission' : 'working';
  const added = decisions.some(d => !s.decisions.some(x => x.id === d.id));
  return { session: { ...s, decisions, status, seen: added ? false : s.seen }, sound: added ? 'attention' : null };
}

export const applyExit = (s: Session): Effect => halt(s, 'error', 'attention');
