import { needsAttention, remaining } from '../shared/session.ts';
import type { Board, Layer, Session, Status } from '../shared/types.ts';

export const STATUS: Record<Status, string> = {
  waiting: '開始待ち', idle: '指示待ち', working: '作業中', question: '質問待ち', permission: '許可待ち', reply: '返答待ち', done: '完了', error: 'エラー', stopped: '停止（開くと再開）',
};

/** 見えない文字と、並び順を変える文字を見えるようにする。確かめて押す内容に使う */
export const reveal = (text: string): string =>
  text.replace(/[^\P{C}\n\t]|[\u115f\u1160\u3164\uffa0]/gu, c => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`);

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
