import type { Session, TaskItem } from './types.ts';

/** 終わっていない作業。null は記録がないこと */
export const remaining = (s: Session): TaskItem[] | null => s.tasks && s.tasks.filter(t => t.status !== 'completed');

/** 枠を強調するか */
export const needsAttention = (s: Session): boolean =>
  s.status === 'done' ? !s.seen : ['waiting', 'question', 'permission', 'reply', 'error'].includes(s.status);
