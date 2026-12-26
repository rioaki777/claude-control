import { needsAttention, remaining } from '../shared/session.ts';
import type { Board, Layer, Session, Status } from '../shared/types.ts';

export const STATUS: Record<Status, string> = {
  idle: '指示待ち', working: '作業中', question: '質問待ち', permission: '許可待ち', reply: '返答待ち', done: '完了', error: 'エラー', stopped: '停止（開くと再開）',
};

export function leftLabel(s: Session): string {
  const r = remaining(s);
  return !r ? '記録なし' : r.length ? `残り${r.length}件` : '残件なし';
}

/** 人の対応を待っているか。未確認の完了は含めない */
export const isStopped = (s: Session): boolean => s.status !== 'done' && needsAttention(s);

/** 画面の並び順 */
export function sessionsIn(b: Board, l: Layer): Session[] {
  return [...l.sessionIds.map(id => b.sessions[id]!), ...l.layers.flatMap(x => sessionsIn(b, x))];
}
export const allSessions = (b: Board): Session[] => b.repos.flatMap(r => sessionsIn(b, r));
