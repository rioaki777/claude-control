import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import type { Board, Session } from '../shared/types.ts';
import { send } from './api.ts';
import { OverviewText } from './Card.tsx';
import { Decisions } from './Decisions.tsx';
import { allSessions, isStopped, leftLabel, STATUS } from './labels.ts';
import { Term } from './Term.tsx';

/** 判断項目にフォーカスを置く。読む前に押してしまわないよう、ボタンには置かない。項目がなければ false */
export function focusDecision(): boolean {
  const e = document.querySelector<HTMLElement>('.decisions');
  e?.focus();
  return !!e;
}

function Summary({ s, onError }: { s: Session; onError(message: string): void }) {
  const [edit, setEdit] = useState(false);
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    send({ type: 'overview', id: s.id, purpose: String(f.get('purpose')), background: String(f.get('background')) }).then(() => setEdit(false), (x: Error) => onError(x.message));
  };
  return (
    <details className="summary" open>
      <summary>タスクの概要</summary>
      {edit ? (
        <form onSubmit={save}>
          <label>目的<textarea name="purpose" rows={2} autoFocus defaultValue={s.purpose} /></label>
          <label>背景と前提<textarea name="background" rows={3} defaultValue={s.background} /></label>
          <div className="row"><button className="primary">保存する</button><button type="button" onClick={() => setEdit(false)}>やめる</button></div>
        </form>
      ) : <><OverviewText s={s} /><button className="link" onClick={() => setEdit(true)}>書き直す</button></>}
    </details>
  );
}

export function Detail({ board, s, onOpen, onBack }: { board: Board; s: Session; onOpen(id: string): void; onBack(): void }) {
  const [run, setRun] = useState(0), [error, setError] = useState(''), focus = useRef(() => {});
  const others = allSessions(board).filter(x => x.id !== s.id && isStopped(x)), waiting = s.decisions.some(d => !d.released);

  // 判断項目があればそこに、なければ端末にフォーカスを置く
  useEffect(() => { if (!waiting || !focusDecision()) focus.current(); }, [run]);
  // 見ている間に終わった分は、確認済みにする
  useEffect(() => {
    const check = () => { if (!s.seen && document.visibilityState === 'visible') void send({ type: 'open', id: s.id }).catch(() => {}); };
    if (s.status === 'done') check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [s.id, s.status, s.seen]);

  return (
    <main className="detail">
      {others.length > 0 && (
        <nav aria-label="ほかに停止中" className="others">
          <span className="need">ほかに停止中</span>
          {others.map(o => <button key={o.id} onClick={() => onOpen(o.id)}>{STATUS[o.status]}: {o.title}</button>)}
        </nav>
      )}
      <div className="title">
        <button className="link" onClick={onBack}>全体に戻る</button>
        <h2>{s.title}</h2>
        <span className={isStopped(s) ? 'need' : ''}>{STATUS[s.status]}</span>
        <span>{leftLabel(s)}</span>
        {s.status === 'error' && <button onClick={() => setRun(run + 1)}>再開する</button>}
      </div>
      {error && <p role="alert" className="offline">{error}</p>}
      <div className="info">
        <Summary s={s} onError={setError} />
        <Decisions s={s} onTerminal={() => focus.current()} onError={setError} />
      </div>
      <Term id={s.id} run={run} focus={focus} onError={setError} />
    </main>
  );
}
