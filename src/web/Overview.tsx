import type { Board, Layer, Repo } from '../shared/types.ts';
import { send } from './api.ts';
import { Card } from './Card.tsx';
import type { DialogState } from './Dialogs.tsx';
import { isStopped, sessionsIn } from './labels.ts';

interface Props { board: Board; onOpen(id: string): void; onDialog(d: DialogState): void }

function Group({ l, depth, path, ...p }: Props & { l: Layer; depth: number; path?: string }) {
  const { board, onDialog } = p, stopped = l.collapsed ? sessionsIn(board, l).filter(isStopped).length : 0;
  return (
    <section className={depth ? 'layer' : 'repo'} data-testid={depth ? 'layer' : 'repo'}>
      <div className="head">
        <button className={`toggle ${stopped ? 'attention' : ''}`} data-nav={l.id} aria-expanded={!l.collapsed}
          onClick={() => void send({ type: 'collapse', id: l.id, collapsed: !l.collapsed })}>
          {l.name}{path && <small> {path}</small>}{stopped > 0 && <span className="count"> 停止中 {stopped}</span>}
        </button>
        <button className="icon" aria-label={`${l.name}にセッションを追加`} onClick={() => onDialog({ kind: 'session', parent: l })}>＋セッション</button>
        {depth < 3 && <button className="icon" aria-label={`${l.name}に層を追加`} onClick={() => onDialog({ kind: 'layer', parent: l })}>＋層</button>}
        <button className="icon" aria-label={`${l.name}を編集`} title="編集" onClick={() => onDialog({ kind: 'edit', id: l.id, name: l.name, what: depth ? 'layer' : 'repo' })}>⋯</button>
      </div>
      {!l.collapsed && (
        <div className="inside">
          {l.sessionIds.length > 0 && (
            <div className="cards">
              {l.sessionIds.map(id => board.sessions[id]!).map(s => (
                <Card key={s.id} s={s} onOpen={() => p.onOpen(s.id)} onEdit={() => onDialog({ kind: 'edit', id: s.id, name: s.title, what: 'session' })} />
              ))}
            </div>
          )}
          {l.layers.map(x => <Group key={x.id} {...p} l={x} depth={depth + 1} />)}
        </div>
      )}
    </section>
  );
}

export function Overview(p: Props) {
  const twice = (r: Repo) => p.board.repos.filter(x => x.name === r.name).length > 1;
  return (
    <main className="overview" data-testid="overview">
      {!p.board.repos.length && <p className="empty">repo を登録すると、その中に層とセッションを追加できます。</p>}
      {p.board.repos.map(r => <Group key={r.id} {...p} l={r} depth={0} path={twice(r) ? r.path : undefined} />)}
      <button className="add-repo" onClick={() => p.onDialog({ kind: 'repo' })}>repo を登録</button>
    </main>
  );
}
