import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

const win = process.platform === 'win32', mac = process.platform === 'darwin';

/** アプリの最上位のフォルダ。src からでも dist からでも同じ深さにある */
export const appRoot = path.resolve(import.meta.dirname, '../..');
/** `cctl` の本体。src から動かすときは .ts をそのまま使う */
export const cliMain = path.resolve(import.meta.dirname, `../cli/main${path.extname(import.meta.filename)}`);

export function findClaude(): string {
  try {
    const found = execFileSync(win ? 'where' : 'which', ['claude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).filter(Boolean);
    const file = win ? found.find(f => f.toLowerCase().endsWith('.exe')) : found[0];
    if (file) return file;
  } catch { /* 見つからない */ }
  throw new Error('claude が見つかりません。Claude Code を入れて、ターミナルで claude が動くことを確かめてください。');
}

/** npm が install script を止めていると、node-pty の補助プログラムに実行権限が付かない */
export function prepareNodePty(): void {
  if (!mac) return;
  const dir = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  for (const f of [`prebuilds/darwin-${process.arch}/spawn-helper`, 'build/Release/spawn-helper']) {
    const file = path.join(dir, f);
    if (existsSync(file)) chmodSync(file, 0o755);
  }
}

export function findChrome(): string {
  const { HOME = '', PROGRAMFILES = '', LOCALAPPDATA = '' } = process.env;
  const file = (mac ? ['/Applications', path.join(HOME, 'Applications')].map(d => path.join(d, 'Google Chrome.app/Contents/MacOS/Google Chrome'))
    : win ? [PROGRAMFILES, process.env['ProgramFiles(x86)'] ?? '', LOCALAPPDATA].map(d => path.join(d, 'Google/Chrome/Application/chrome.exe'))
    : ['/usr/bin/google-chrome', '/usr/bin/chromium']).find(f => existsSync(f));
  if (!file) throw new Error('Google Chrome が見つかりません。普段のブラウザで開くと、ブラウザを操作する agent から守れないため、起動を中止しました。');
  return file;
}

/** 接続先はアプリに固定する。同じホストの別のポートを開かされても、cookie が渡らない */
export const chromeArgs = (profile: string, app: string): string[] => [
  `--user-data-dir=${profile}`, '--incognito', '--disable-extensions', '--disable-sync', '--no-first-run', '--no-default-browser-check', '--window-size=1440,900',
  '--remote-debugging-pipe', `--host-resolver-rules=MAP * ${new URL(app).host}`, '--app=about:blank',
];

/** ログイン URL を、ほかのプロセスから見える引数ではなく、パイプで渡す */
async function navigate(p: ChildProcess, url: () => string): Promise<void> {
  const [, , , input, output] = p.stdio as unknown as [null, null, null, Writable, Readable];
  const waiting = new Map<number, (result: any) => void>();
  let n = 0, buf = '';
  input.on('error', () => {});
  output.on('error', () => {}).setEncoding('utf8').on('data', d => {
    const parts = (buf + d).split('\0');
    buf = parts.pop()!;
    for (const x of parts.map(t => JSON.parse(t))) { waiting.get(x.id)?.(x.result); waiting.delete(x.id); }
  });
  const call = (method: string, params: object = {}, sessionId?: string) => new Promise<any>(ok => {
    waiting.set(++n, ok);
    input.write(`${JSON.stringify({ id: n, method, params, sessionId })}\0`);
  });
  for (;;) {
    const page = (await call('Target.getTargets')).targetInfos.find((t: { type: string }) => t.type === 'page');
    if (!page) { await sleep(100); continue; }
    const { sessionId } = await call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    await call('Page.navigate', { url: url() }, sessionId);
    return void await call('Target.detachFromTarget', { sessionId });
  }
}

/** 画面を専用の Chrome で開く。先に細工されたプロファイルを使わないよう、開くたびに新しく作る */
export class ChromeWindow {
  #home: string;
  #app: string;
  #extra: string[];
  #chrome = findChrome();
  #now: { stop(): Promise<void> } | null = null;

  constructor(home: string, app: string, extra: string[] = []) {
    this.#home = home;
    this.#app = app;
    this.#extra = extra;
    mkdirSync(home, { recursive: true });
    for (const f of readdirSync(home)) if (f.startsWith('chrome-')) void this.#discard(path.join(home, f));
  }

  /** 使用中で消せなければ、次の起動で消す */
  async #discard(dir: string): Promise<void> {
    for (let i = 0; i < 8; i++) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      // 終わりかけの Chrome の補助プロセスが、消したあとに作り直すことがある
      await sleep(250);
      if (!existsSync(dir)) return;
    }
  }

  /** zoom は拡大率（%） */
  async open(url: () => string, zoom = 100): Promise<void> {
    await this.close();
    const dir = mkdtempSync(path.join(this.#home, 'chrome-'));
    // Chrome は拡大率を、1.2 の何乗かで持つ
    mkdirSync(path.join(dir, 'Default'));
    writeFileSync(path.join(dir, 'Default/Preferences'), JSON.stringify({ partition: { default_zoom_level: { x: Math.log(zoom / 100) / Math.log(1.2) } } }));
    const p = spawn(this.#chrome, [...chromeArgs(dir, this.#app), ...this.#extra], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const ended = new Promise<void>(ok => p.once('exit', () => ok()).once('error', () => ok())).then(() => this.#discard(dir));
    this.#now = {
      async stop() {
        (p.stdio[3] as Writable).write(`${JSON.stringify({ id: 0, method: 'Browser.close' })}\0`);
        const late = setTimeout(() => p.kill('SIGKILL'), 2000);
        await Promise.race([ended, sleep(6000)]);
        clearTimeout(late);
      },
    };
    const failed = (): never => { throw new Error('専用の Chrome で画面を開けませんでした。Enter を押すと、もう一度開きます。'); };
    await Promise.race([navigate(p, url), ended.then(failed), sleep(15_000, undefined, { ref: false }).then(failed)]);
  }

  async close(): Promise<void> { await this.#now?.stop(); this.#now = null; }
}

/** 普段のブラウザで開く。専用の Chrome で開くと、同じホストの開発サーバーに cookie が渡る */
export function openLink(url: string): void {
  const [file, args] = mac ? ['open', [url]] : win ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(file as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
