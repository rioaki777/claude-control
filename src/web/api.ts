import { useSyncExternalStore } from 'react';
import type { ClientMsg, Command, ServerMsg } from '../shared/protocol.ts';
import type { Board } from '../shared/types.ts';

type Listener = (m: ServerMsg | { type: 'open' }) => void;
const listeners = new Set<Listener>(), watchers = new Set<() => void>();
let state: { board: Board | null; online: boolean; replaced: boolean } = { board: null, online: true, replaced: false };
let ws: WebSocket;

const set = (next: Partial<typeof state>) => { state = { ...state, ...next }; for (const f of watchers) f(); };

function connect(): void {
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => { set({ online: true }); for (const f of listeners) f({ type: 'open' }); };
  ws.onmessage = e => {
    const m = JSON.parse(e.data) as ServerMsg;
    if (m.type === 'board') set({ board: m.board });
    for (const f of listeners) f(m);
  };
  ws.onclose = e => {
    if (e.code === 4001) return set({ board: null, replaced: true });
    set({ online: false }); setTimeout(connect, 1000); };
}
connect();

export const socket = {
  post(m: ClientMsg): void { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); },
  /** 'open' は、つながったとき（つなぎ直したときも含む）に届く */
  on(f: Listener): () => void { listeners.add(f); return () => { listeners.delete(f); }; },
};

const useApp = () => useSyncExternalStore(f => { watchers.add(f); return () => watchers.delete(f); }, () => state);
export const useBoard = (): Board | null => useApp().board;
export const useReplaced = (): boolean => useApp().replaced;
export const useOnline = (): boolean => useApp().online;

export async function send(c: Command): Promise<{ id?: string }> {
  const r = await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) })
    .catch(() => { throw new Error('アプリに接続できません'); });
  const x = await r.json() as { id?: string; error?: string };
  if (!r.ok) throw new Error(x.error ?? '処理に失敗しました');
  return x;
}
