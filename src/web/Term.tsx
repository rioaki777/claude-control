import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, type RefObject } from 'react';
import { send, socket } from './api.ts';

/** この Chrome では、アプリ以外のページを開かない */
const openLink = (_: MouseEvent, url: string) => { void send({ type: 'link', url }).catch(() => {}); };

/** run を変えると、claude を起動し直してつなぎ直す */
export function Term({ id, run, focus, onError }: { id: string; run: number; focus: RefObject<() => void>; onError(message: string): void }) {
  const box = useRef<HTMLDivElement>(null), fail = useRef(onError);
  fail.current = onError;

  useEffect(() => {
    const term = new Terminal({
      allowProposedApi: true, macOptionIsMeta: true, scrollback: 5000, fontSize: 13, fontFamily: 'Menlo, Consolas, "Hiragino Sans", monospace',
      theme: { background: '#10223a', foreground: '#dfeaf4', selectionBackground: '#4a6a8c' }, linkHandler: { activate: openLink },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.loadAddon(new WebLinksAddon(openLink));
    term.unicode.activeVersion = '11';
    term.open(box.current!);
    fit.fit();
    focus.current = () => term.focus();

    const input = (data: string) => socket.post({ type: 'input', id, data });
    term.onData(input);
    term.attachCustomKeyEventHandler(e => {
      // 端末では Shift+Enter と Enter を区別できないため、Claude Code が改行と見なす形で送る
      if (e.key !== 'Enter' || !e.shiftKey || e.isComposing) return true;
      e.preventDefault();
      if (e.type === 'keydown') input('\x1b\r');
      return false;
    });

    let live = true, timer: number | undefined;
    const attach = () => { if (live) socket.post({ type: 'attach', id, cols: term.cols, rows: term.rows }); };
    const off = socket.on(m => {
      if (m.type === 'open') return attach();
      if (!('data' in m) || m.id !== id) return;
      if (m.type === 'snapshot') term.reset();
      term.write(m.data);
    });
    send({ type: 'open', id }).then(attach, e => fail.current(e.message));

    const watch = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { cols, rows } = term;
        fit.fit();
        if (cols !== term.cols || rows !== term.rows) socket.post({ type: 'resize', id, cols: term.cols, rows: term.rows });
      }, 100);
    });
    watch.observe(box.current!);
    return () => { live = false; clearTimeout(timer); watch.disconnect(); off(); socket.post({ type: 'detach', id }); term.dispose(); };
  }, [id, run, focus]);

  return <div className="term" data-testid="terminal" ref={box} />;
}
