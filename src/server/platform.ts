import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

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

/** Mac で Chrome があれば、アドレス欄のない独立したウィンドウで開く */
export function openBrowser(url: string): void {
  const chrome = ['/Applications', path.join(process.env.HOME ?? '', 'Applications')].map(d => path.join(d, 'Google Chrome.app')).find(existsSync);
  const [file, args] = mac ? ['open', chrome ? ['-na', chrome, '--args', `--app=${url}`] : [url]]
    : win ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(file as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
