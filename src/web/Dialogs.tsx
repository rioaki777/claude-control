import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import type { Board, Layer, Repo } from '../shared/types.ts';
import { send } from './api.ts';

export type DialogState =
  | { kind: 'repo' }
  | { kind: 'layer'; parent: Layer }
  | { kind: 'session'; parent: Layer }
  | { kind: 'edit'; id: string; name: string; what: 'repo' | 'layer' | 'session' };

export function Shell({ title, onClose, action, submit, children }: { title: string; onClose(): void; action: string; submit(f: FormData): Promise<unknown>; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), [error, setError] = useState('');
  useEffect(() => { ref.current!.showModal(); }, []);
  const onSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    submit(new FormData(e.currentTarget)).then(onClose, (x: Error) => setError(x.message));
  };
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <form onSubmit={onSubmit}>
        <h2>{title}</h2>
        {children}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="row end">
          <button type="button" onClick={onClose}>やめる</button>
          <button className="primary">{action}</button>
        </div>
      </form>
    </dialog>
  );
}

const text = (f: FormData, name: string) => String(f.get(name) ?? '');

/** 置き場所の候補。セッションは起動したフォルダを変えられないので、同じ repo の中だけにする */
function places(b: Board, id: string, isLayer: boolean): { current: string; options: { id: string; label: string }[] } {
  const has = (l: Layer): boolean => l.sessionIds.includes(id) || l.layers.some(x => x.id === id || has(x));
  const repo = b.repos.find(has) as Repo;
  const options: { id: string; label: string }[] = [];
  let current = '';
  const visit = (l: Layer, label: string) => {
    if (isLayer && l.id === id) return;
    if (l.sessionIds.includes(id) || l.layers.some(x => x.id === id)) current = l.id;
    options.push({ id: l.id, label });
    for (const x of l.layers) visit(x, `${label} / ${x.name}`);
  };
  visit(repo, repo.name);
  return { current, options };
}

export function Dialogs({ state, board, onClose, onCreated }: { state: DialogState; board: Board; onClose(): void; onCreated(id: string): void }) {
  const [confirm, setConfirm] = useState(false), [error, setError] = useState('');
  // 削除した直後は盤面に対象がないので、開いたときの候補を使う
  const [place] = useState(() => (state.kind === 'edit' && state.what !== 'repo' ? places(board, state.id, state.what === 'layer') : null));
  if (state.kind === 'repo')
    return (
      <Shell title="repo を登録" action="登録する" onClose={onClose} submit={f => send({ type: 'addRepo', path: text(f, 'path') })}>
        <label>フォルダのパス<input name="path" autoFocus required placeholder="~/work/shop-web" spellCheck={false} /></label>
      </Shell>
    );
  if (state.kind === 'layer')
    return (
      <Shell title={`「${state.parent.name}」に層を追加`} action="追加する" onClose={onClose} submit={f => send({ type: 'addLayer', parentId: state.parent.id, name: text(f, 'name') })}>
        <label>層の名前<input name="name" autoFocus required maxLength={40} /></label>
      </Shell>
    );
  if (state.kind === 'session')
    return (
      <Shell title={`「${state.parent.name}」にセッションを追加`} action="追加する" onClose={onClose}
        submit={async f => onCreated((await send({ type: 'create', containerId: state.parent.id, title: text(f, 'title'), purpose: text(f, 'purpose'), background: text(f, 'background'), prompt: text(f, 'prompt') })).id!)}>
        <label>タイトル<input name="title" autoFocus required maxLength={80} /></label>
        <label>目的<input name="purpose" placeholder="空なら、Claude が指示の内容から登録します" /></label>
        <label>背景と前提<textarea name="background" rows={2} /></label>
        <label>最初の指示<textarea name="prompt" rows={3} /></label>
      </Shell>
    );

  const { id, what } = state;
  const remove = () => send({ type: 'remove', id }).then(onClose, (e: Error) => setError(e.message));
  return (
    <Shell title={`「${state.name}」を編集`} action="保存する" onClose={onClose}
      submit={async f => {
        const name = text(f, 'name'), to = text(f, 'to');
        if (name !== state.name) await send({ type: 'rename', id, name });
        if (place && to !== place.current) await send({ type: 'move', id, to, index: 999 });
      }}>
      <label>名前<input name="name" autoFocus required maxLength={80} defaultValue={state.name} /></label>
      {place && (
        <label>置き場所
          <select name="to" defaultValue={place.current}>{place.options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        </label>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {what !== 'session' ? <button type="button" className="danger" onClick={remove}>{what === 'repo' ? '一覧から外す' : '削除する'}</button>
        : !confirm ? <button type="button" className="danger" onClick={() => setConfirm(true)}>セッションを閉じる</button>
          : (
            <div className="confirm">
              <p>claude を終了し、カードを一覧から外します。会話の履歴は Claude Code に残ります。</p>
              <button type="button" className="danger" onClick={remove}>閉じる</button>
            </div>
          )}
    </Shell>
  );
}
