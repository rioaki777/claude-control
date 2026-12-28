import { useEffect, useRef, useState, type FocusEvent, type PointerEvent, type SubmitEvent } from 'react';
import type { Command } from '../shared/protocol.ts';
import type { Board, Session } from '../shared/types.ts';
import { send } from './api.ts';
import { OverviewText } from './Card.tsx';
import { Decisions } from './Decisions.tsx';
import { allSessions, isStopped, leftLabel, reveal, STATUS } from './labels.ts';
import { Term } from './Term.tsx';

/** 判断項目にフォーカスを置く。読む前に押してしまわないよう、ボタンには置かない。項目がなければ false */
export function focusDecision(): boolean {
  const e = document.querySelector<HTMLElement>('.decisions');
  e?.focus();
  return !!e;
}

/** agent が追加したセッション。同じ追加元の分を並べ、指示を読んでから開始できるようにする */
function Waiting({ board, s, onError }: { board: Board; s: Session; onError(message: string): void }) {
  const list = allSessions(board).filter(x => x.status === 'waiting' && x.parentId === s.parentId), parent = board.sessions[s.parentId ?? ''];
  const run = (c: Command) => { send(c).catch((e: Error) => onError(e.message)); };
  return (
    <div role="group" aria-label="開始待ち" className="decisions" tabIndex={-1}>
      <p>{parent ? `「${parent.title}」の Claude が追加しました。` : 'Claude が追加しました。'}開始すると、次の指示で動き始めます。</p>
      {list.map(x => (
        <section key={x.id} className="decision">
          <h3>{reveal(x.title)}</h3>
          <pre>{reveal(x.prompt ?? '') || '最初の指示はありません'}</pre>
          <div className="row">
            <button aria-label={`「${x.title}」を開始`} onClick={() => run({ type: 'start', ids: [x.id] })}>開始</button>
            <button aria-label={`「${x.title}」を破棄`} onClick={() => run({ type: 'remove', id: x.id })}>破棄</button>
          </div>
        </section>
      ))}
      {list.length > 1 && <div className="row"><button className="primary" onClick={() => run({ type: 'start', ids: list.map(x => x.id) })}>{list.length}件すべて開始</button></div>}
    </div>
  );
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

type Side = 'info' | 'term';
const sideOf = (e: EventTarget): Side | null => ((e as Element).closest('.term') ? 'term' : (e as Element).closest('.info') ? 'info' : null);

/** 最後にフォーカスかクリックを受けた側。ボタンを離す前に幅を変えると、クリックが別の場所に当たるため、離すまで待つ */
function useSide(deciding: boolean) {
  const [side, setSide] = useState<Side>(deciding ? 'info' : 'term'), pressed = useRef(false), next = useRef<Side | null>(null);
  useEffect(() => {
    const up = () => setTimeout(() => { pressed.current = false; if (next.current) setSide(next.current); next.current = null; });
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
    return () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); };
  }, []);
  // 答え終わると、フォーカスのあったボタンごと消える
  useEffect(() => { if (!deciding && !document.activeElement?.closest('.info')) setSide('term'); }, [deciding]);
  return {
    'data-side': side,
    onPointerDownCapture: (e: PointerEvent) => { pressed.current = true; next.current = sideOf(e.target); },
    onFocusCapture: (e: FocusEvent) => { const to = sideOf(e.target); if (to && pressed.current) next.current = to; else if (to) setSide(to); },
  };
}

export function Detail({ board, s, onOpen, onBack }: { board: Board; s: Session; onOpen(id: string): void; onBack(): void }) {
  const [run, setRun] = useState(0), [error, setError] = useState(''), focus = useRef(() => {});
  const others = allSessions(board).filter(x => x.id !== s.id && isStopped(x)), waiting = s.status === 'waiting' || s.decisions.some(d => !d.released), side = useSide(waiting);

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
    <main className="detail" {...side}>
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
        {s.status === 'waiting' && <Waiting board={board} s={s} onError={setError} />}
        <Decisions s={s} onTerminal={() => focus.current()} onError={setError} />
      </div>
      {s.status !== 'waiting' && <Term id={s.id} run={run} focus={focus} onError={setError} />}
    </main>
  );
}
