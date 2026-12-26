import { spawn } from 'node:child_process';
import serialize from '@xterm/addon-serialize';
import unicode from '@xterm/addon-unicode11';
import headless from '@xterm/headless';
import pty from 'node-pty';
import { prepareNodePty } from './platform.ts';

prepareNodePty();

/** Windows の node-pty の kill は、別のプロセスの例外を端末に出すため使わない */
function endTree(p: pty.IPty): void {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => p.kill());
  else p.kill();
}

export interface TerminalOptions { file: string; args: string[]; cwd: string; env: Record<string, string>; cols: number; rows: number }

/** claude を動かす端末。画面の写しを持ち、あとから表示しても続きから見られる */
export class Terminal {
  #pty: pty.IPty;
  #screen: headless.Terminal;
  #serializer = new serialize.SerializeAddon();
  #listeners = new Set<(d: string) => void>();
  #exited = false;
  #exit: Promise<number>;

  constructor(o: TerminalOptions) {
    this.#screen = new headless.Terminal({ cols: o.cols, rows: o.rows, scrollback: 5000, allowProposedApi: true });
    this.#screen.loadAddon(this.#serializer as never);
    this.#screen.loadAddon(new unicode.Unicode11Addon() as never);
    this.#screen.unicode.activeVersion = '11';
    this.#pty = pty.spawn(o.file, o.args, { cwd: o.cwd, env: o.env, cols: o.cols, rows: o.rows, name: 'xterm-256color' });
    // 写しに反映し終えてから配るので、attach の時点で写しと続きがちょうどつながる
    this.#pty.onData(d => this.#screen.write(d, () => { for (const f of this.#listeners) f(d); }));
    // 端末への問い合わせには、画面が開いていればブラウザ側が答える
    this.#screen.onData(d => { if (!this.#listeners.size) this.write(d); });
    this.#exit = new Promise(done => this.#pty.onExit(e => { this.#exited = true; this.#screen.write('', () => done(e.exitCode)); }));
  }

  get pid(): number { return this.#pty.pid; }
  get exited(): Promise<number> { return this.#exit; }

  /** いまの画面を1回渡し、そのあとの出力を順に渡す。戻り値で止める */
  attach(onSnapshot: (d: string) => void, onData: (d: string) => void): () => void {
    let stopped = false;
    this.#screen.write('', () => {
      if (stopped) return;
      onSnapshot(this.#serializer.serialize());
      this.#listeners.add(onData);
    });
    return () => { stopped = true; this.#listeners.delete(onData); };
  }

  /** 画面の文字だけを返す */
  text(): string {
    const b = this.#screen.buffer.active;
    return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) ?? '').join('\n');
  }

  write(d: string): void { if (!this.#exited) this.#pty.write(d); }

  resize(cols: number, rows: number): void {
    if (this.#exited || !(cols > 1 && rows > 1)) return;
    // 終了が伝わる前の端末は、大きさを変えられない
    try { this.#pty.resize(cols, rows); } catch { return; }
    this.#screen.resize(cols, rows);
  }

  async kill(): Promise<void> {
    if (this.#exited) return;
    endTree(this.#pty);
    const late = setTimeout(() => { try { process.kill(this.pid, 'SIGKILL'); } catch { /* 終了済み */ } }, 3000);
    await Promise.race([this.#exit, new Promise(r => setTimeout(r, 5000).unref())]);
    clearTimeout(late);
  }
}
