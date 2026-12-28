export type Status = 'waiting' | 'idle' | 'working' | 'question' | 'permission' | 'reply' | 'done' | 'error' | 'stopped';

export interface TaskItem { id: string; subject: string; status: 'pending' | 'in_progress' | 'completed' }

export interface QuestionItem {
  /** 元の question の全文。回答の対応づけに使う */
  key: string;
  header: string;
  premise: string;
  ask: string;
  reason: string;
  options: { label: string; description: string; recommended: boolean }[];
  multiSelect: boolean;
  answerable: boolean;
}

/** released は、回答を端末に任せたこと。画面には出さないが、回答されるまで待ちの状態を保つ */
export type Decision = { id: string; released?: boolean } & (
  | { kind: 'question'; items: QuestionItem[] }
  | { kind: 'permission'; tool: string; detail: string }
  | { kind: 'plan'; plan: string }
);

export type Answer =
  | { kind: 'question'; answers: Record<string, string[]> }
  | { kind: 'permission'; allow: boolean }
  | { kind: 'terminal' };

export interface Session {
  id: string;
  title: string;
  purpose: string;
  background: string;
  /** `cctl add` で追加した元のセッション */
  parentId: string | null;
  claudeSessionId: string;
  hasConversation: boolean;
  overviewRequested: boolean;
  /** null は、タスク一覧がまだ作られていないこと */
  tasks: TaskItem[] | null;
  status: Status;
  seen: boolean;
  decisions: Decision[];
  /** 開始待ちの間だけ持つ、最初の指示 */
  prompt?: string;
}

export interface Layer { id: string; name: string; collapsed: boolean; layers: Layer[]; sessionIds: string[] }
export interface Repo extends Layer { path: string }

export type KeyAction = 'overview' | 'nextStopped' | 'toggleFocus';
/** zoom は専用の Chrome の拡大率（%）。画面を開くときに使う */
export interface Settings { sound: boolean; addLimit: number; zoom: number; keys: Record<KeyAction, string> }

export interface Board { version: 1; repos: Repo[]; sessions: Record<string, Session>; settings: Settings }

export const defaultSettings: Settings = {
  sound: true,
  addLimit: 10,
  zoom: 100,
  keys: { overview: 'Mod+ArrowUp', nextStopped: 'Mod+J', toggleFocus: 'Mod+ArrowDown' },
};
