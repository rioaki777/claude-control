import { useEffect, useRef, useState } from 'react';
import { send, socket, useBoard, useOnline, useReplaced } from './api.ts';
import { Detail, focusDecision } from './Detail.tsx';
import { Dialogs, type DialogState } from './Dialogs.tsx';
import { matchKey, nextFocus, nextStopped } from './keys.ts';
import { allSessions, isStopped } from './labels.ts';
import { Overview } from './Overview.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';
import { play, useSoundReady } from './sound.ts';

const isMac = /Mac/.test(navigator.platform);
const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const;
const navItem = (id: string | null) => (id ? document.querySelector<HTMLElement>(`[data-nav="${id}"]`) : null);
const focusedItem = () => (document.activeElement as HTMLElement | null)?.dataset?.nav ?? null;

function moveFocus(dir: 'up' | 'down' | 'left' | 'right'): void {
  const rects = [...document.querySelectorAll<HTMLElement>('[data-nav]')].map(e => {
    const r = e.getBoundingClientRect();
    return { id: e.dataset.nav!, x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const e = navItem(nextFocus(rects, focusedItem() ?? '', dir));
  e?.focus();
  e?.scrollIntoView({ block: 'nearest' });
}

function toggleFocus(): void {
  const term = document.querySelector<HTMLElement>('.term textarea');
  if (document.activeElement !== term) term?.focus();
  else if (!focusDecision()) document.querySelector<HTMLElement>('.summary summary')?.focus();
}

export function App() {
  const board = useBoard(), online = useOnline(), replaced = useReplaced(), soundReady = useSoundReady();
  const [dialog, setDialog] = useState<DialogState | null>(null), [settingsOpen, setSettingsOpen] = useState(false);
  const [opened, setOpened] = useState<string | null>(null), last = useRef<string | null>(null);
  const session = opened ? board?.sessions[opened] : undefined;

  const open = (id: string) => { last.current = id; setOpened(id); };
  useEffect(() => { if (board && opened && !board.sessions[opened]) setOpened(null); }, [board, opened]);
  useEffect(() => { if (!opened) navItem(last.current)?.focus(); }, [opened]);

  /** Enter を押し始めたときに開いていた画面 */
  const enterAt = useRef<string | null>(null);
  const now = useRef({ board, opened });
  now.current = { board, opened };
  useEffect(() => socket.on(m => { if (m.type === 'sound' && now.current.board?.settings.sound) play(m.sound); }), []);

  // 端末が先に受け取らないよう、捕捉の段階で調べる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { board, opened } = now.current;
      if (e.key === 'Enter') {
        if (!e.repeat) enterAt.current = opened;
        // 押し続けた Enter を、開いた先の画面には渡さない
        else if (enterAt.current !== opened) { e.preventDefault(); e.stopPropagation(); return; }
      }
      if (!board || document.querySelector('dialog[open]')) return;
      const action = matchKey(e, board.settings.keys, isMac);
      if (action) {
        e.preventDefault();
        e.stopPropagation();
        if (action === 'overview') setOpened(null);
        if (action === 'toggleFocus' && opened) toggleFocus();
        const id = action === 'nextStopped' && nextStopped(board, opened ?? focusedItem());
        if (id) open(id);
        return;
      }
      const dir = ARROWS[e.key as keyof typeof ARROWS];
      if (!dir || opened || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      moveFocus(dir);
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);

  if (replaced) return <p role="alert" className="offline">新しい画面でログインしたため、この画面からは操作できません。心当たりがなければ、cctl start を実行したターミナルで Enter を押してください。</p>;
  if (!board) return online ? null : <p role="alert" className="offline">アプリとの接続が切れました。cctl start を実行したターミナルで Enter を押し、開き直してください。</p>;
  const all = allSessions(board), count = (f: (s: (typeof all)[number]) => boolean) => all.filter(f).length, { sound } = board.settings;
  // 音を出せるようになる前の1回目のクリックは、有効にするためのもの
  const soundClick = () => { if (!sound || soundReady) void send({ type: 'settings', settings: { sound: !sound } }).catch(() => {}); };
  return (
    <>
      <header className="top">
        <h1>全{all.length}セッション</h1>
        <span className={count(isStopped) ? 'need' : ''}>停止中 {count(isStopped)}</span>
        <span>作業中 {count(s => s.status === 'working')}</span>
        <span>完了 {count(s => s.status === 'done')}</span>
        <SoundButton label={!sound ? '音: オフ' : soundReady ? '音: オン' : '音: クリックで有効になります'} onClick={soundClick} />
        <button className="link" onClick={() => setSettingsOpen(true)}>設定</button>
      </header>
      {!online && <p role="alert" className="offline">アプリとの接続が切れました。cctl start を実行したターミナルで Enter を押し、開き直してください。</p>}
      {session ? <Detail key={session.id} board={board} s={session} onOpen={open} onBack={() => setOpened(null)} />
        : <Overview board={board} onOpen={open} onDialog={setDialog} />}
      {dialog && <Dialogs key={JSON.stringify(dialog)} state={dialog} board={board} onClose={() => setDialog(null)} onCreated={open} />}
      {settingsOpen && <SettingsPanel settings={board.settings} isMac={isMac} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

/** 音を有効にする処理は pointerdown で走るため、押し始めたときの表示に合わせて動かす */
function SoundButton({ label, onClick }: { label: string; onClick(): void }) {
  const pressed = useRef<(() => void) | null>(null);
  return <button className="link" onPointerDownCapture={() => { pressed.current = onClick; }} onClick={() => { (pressed.current ?? onClick)(); pressed.current = null; }}>{label}</button>;
}
