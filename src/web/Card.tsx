import { useState } from 'react';
import { needsAttention, remaining } from '../shared/session.ts';
import type { Session } from '../shared/types.ts';
import { leftLabel, STATUS } from './labels.ts';

export function OverviewText({ s }: { s: Session }) {
  const left = remaining(s);
  return (
    <dl>
      <dt>目的</dt><dd>{s.purpose || 'まだ登録されていません'}</dd>
      <dt>背景と前提</dt><dd>{s.background || 'まだ登録されていません'}</dd>
      <dt>残っている作業</dt>
      <dd>{!left ? '記録なし' : !left.length ? '残件なし' : <ul>{left.map(t => <li key={t.id}>{t.subject}{t.status === 'in_progress' && '（作業中）'}</li>)}</ul>}</dd>
    </dl>
  );
}

export function Card({ s, onOpen, onEdit }: { s: Session; onOpen(): void; onEdit(): void }) {
  const [more, setMore] = useState(false);
  return (
    <article data-testid="card" className={`card s-${s.status} ${needsAttention(s) ? 'attention' : ''}`}>
      <button className="main" data-nav={s.id} onClick={onOpen}
        onKeyDown={e => { if (e.key === ' ') { e.preventDefault(); setMore(!more); } }} onKeyUp={e => { if (e.key === ' ') e.preventDefault(); }}>
        <span className="meta"><span className="status">{STATUS[s.status]}</span><span>{leftLabel(s)}</span></span>
        <strong>{s.title}</strong>
      </button>
      <div className="foot">
        <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>目的と背景</button>
        <button className="icon" aria-label={`${s.title}を編集`} title="編集" onClick={onEdit}>⋯</button>
      </div>
      {more && <OverviewText s={s} />}
    </article>
  );
}
