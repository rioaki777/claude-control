import { useState } from 'react';
import { useBoard, useOnline } from './api.ts';
import { Dialogs, type DialogState } from './Dialogs.tsx';
import { allSessions, isStopped } from './labels.ts';
import { Overview } from './Overview.tsx';

export function App() {
  const board = useBoard(), online = useOnline(), [dialog, setDialog] = useState<DialogState | null>(null);
  if (!board) return online ? null : <p role="alert" className="offline">アプリとの接続が切れました。ターミナルで cctl start を実行してください。</p>;
  const all = allSessions(board), count = (f: (s: (typeof all)[number]) => boolean) => all.filter(f).length;
  return (
    <>
      <header className="top">
        <h1>全{all.length}セッション</h1>
        <span className={count(isStopped) ? 'need' : ''}>停止中 {count(isStopped)}</span>
        <span>作業中 {count(s => s.status === 'working')}</span>
        <span>完了 {count(s => s.status === 'done')}</span>
      </header>
      {!online && <p role="alert" className="offline">アプリとの接続が切れました。ターミナルで cctl start が動いているかを確かめてください。</p>}
      <Overview board={board} onOpen={() => {}} onDialog={setDialog} />
      {dialog && <Dialogs key={JSON.stringify(dialog)} state={dialog} board={board} onClose={() => setDialog(null)} onCreated={() => {}} />}
    </>
  );
}
