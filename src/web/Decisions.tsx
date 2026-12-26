import { useState, type ReactNode } from 'react';
import type { Answer, Decision, QuestionItem, Session } from '../shared/types.ts';
import { send } from './api.ts';
import { reveal } from './labels.ts';

interface Draft { picked: string[]; free: string }
/** 書きかけの回答。ほかのセッションを開いている間も残す */
const kept = new Map<string, Record<string, Draft>>();
const empty: Draft = { picked: [], free: '' };
const values = (d: Draft) => [...d.picked, ...(d.free.trim() ? [d.free.trim()] : [])];

const Section = ({ title, children }: { title: string; children: ReactNode }) => <details open><summary>{title}</summary><div className="text">{children}</div></details>;

function Question({ q, n, open, draft, onChange }: { q: QuestionItem; n: number; open: boolean; draft: Draft; onChange(d: Draft): void }) {
  const pick = (label: string, on: boolean) => onChange(q.multiSelect
    ? { ...draft, picked: on ? [...draft.picked, label] : draft.picked.filter(x => x !== label) }
    : { picked: [label], free: '' });
  const write = (free: string) => onChange({ picked: q.multiSelect || !free ? draft.picked : [], free });
  return (
    <details className="decision" data-testid="question" open={open}>
      <summary><span>判断{n}: </span><span>{q.header || q.ask}</span>{values(draft).length > 0 && <span className="ok">（回答済み）</span>}</summary>
      {q.premise && <Section title="前提">{q.premise}</Section>}
      <Section title="決めてほしいこと">{q.ask}</Section>
      <Section title={q.multiSelect ? '対応案（複数選べます）' : '対応案'}>
        {q.options.map(o => (
          <label key={o.label} className="option">
            {q.answerable && <input type={q.multiSelect ? 'checkbox' : 'radio'} name={q.key} checked={draft.picked.includes(o.label)} onChange={e => pick(o.label, e.target.checked)} />}
            <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}</span>
          </label>
        ))}
        {q.answerable && <label className="free">自由記述<input value={draft.free} onChange={e => write(e.target.value)} /></label>}
      </Section>
      {q.reason && <Section title="推奨と理由">{[q.options.filter(o => o.recommended).map(o => o.label).join('、'), q.reason].filter(Boolean).join('\n')}</Section>}
    </details>
  );
}

function One({ d, first, answer }: { d: Decision; first: boolean; answer(a: Answer): void }) {
  const [drafts, set] = useState(kept.get(d.id) ?? {});
  const setDrafts = (x: Record<string, Draft>) => { kept.set(d.id, x); set(x); };
  const terminal = <button onClick={() => answer({ kind: 'terminal' })}>ターミナルで答える</button>;
  if (d.kind === 'permission')
    return (
      <section className="decision" data-testid="permission">
        <h3>{reveal(d.tool)} の実行を許可しますか？</h3>
        <pre>{reveal(d.detail)}</pre>
        <div className="row">
          <button className="primary" onClick={() => answer({ kind: 'permission', allow: true })}>許可する</button>
          <button onClick={() => answer({ kind: 'permission', allow: false })}>許可しない</button>
          {terminal}
        </div>
      </section>
    );
  if (d.kind === 'plan')
    return <section className="decision" data-testid="plan"><h3>計画の承認</h3><pre>{d.plan}</pre>{terminal}</section>;

  const draft = (q: QuestionItem) => drafts[q.key] ?? empty, answerable = d.items.every(q => q.answerable);
  return (
    <>
      {d.items.map((q, i) => <Question key={i} q={q} n={i + 1} open={first && i === 0} draft={draft(q)} onChange={x => setDrafts({ ...drafts, [q.key]: x })} />)}
      <div className="row">
        {answerable && (
          <button className="primary" disabled={d.items.some(q => !values(draft(q)).length)}
            onClick={() => answer({ kind: 'question', answers: Object.fromEntries(d.items.map(q => [q.key, values(draft(q))])) })}>回答を送る</button>
        )}
        {terminal}
      </div>
    </>
  );
}

export function Decisions({ s, onTerminal, onError }: { s: Session; onTerminal(): void; onError(message: string): void }) {
  const answer = (d: Decision) => (a: Answer) => {
    send({ type: 'answer', id: s.id, decisionId: d.id, answer: a }).then(() => { kept.delete(d.id); if (a.kind === 'terminal') onTerminal(); }, (e: Error) => onError(e.message));
  };
  const shown = s.decisions.filter(d => !d.released);
  if (!shown.length) return null;
  return <div role="group" aria-label="判断項目" className="decisions" tabIndex={-1}>{shown.map((d, i) => <One key={d.id} d={d} first={i === 0} answer={answer(d)} />)}</div>;
}
