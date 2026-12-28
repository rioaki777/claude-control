import type { Session, Status, TaskItem } from './types.ts';

export const STATUS: Record<Status, string> = {
  waiting: '開始待ち', idle: '指示待ち', working: '作業中', question: '質問あり', permission: '許可待ち', reply: '途中で停止', done: '完了', error: 'エラー', stopped: '停止（開くと再開）',
};

/** 終わっていない作業。null は記録がないこと */
export const remaining = (s: Session): TaskItem[] | null => s.tasks && s.tasks.filter(t => t.status !== 'completed');

/** 枠を強調するか */
export const needsAttention = (s: Session): boolean =>
  s.status === 'done' ? !s.seen : ['waiting', 'question', 'permission', 'reply', 'error'].includes(s.status);
