import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { startServer } from '../src/server/http.ts';
import { Manager } from '../src/server/manager.ts';
import { chromeArgs, ChromeWindow, findChrome } from '../src/server/platform.ts';

test('専用のプロファイルで、履歴、拡張機能、同期を止めて開く。接続先はアプリだけにする', () => {
  const args = chromeArgs('/tmp/p', 'http://127.0.0.1:5');
  expect(args).toEqual(expect.arrayContaining([
    '--user-data-dir=/tmp/p', '--incognito', '--disable-extensions', '--disable-sync', '--no-first-run', '--remote-debugging-pipe', '--host-resolver-rules=MAP * 127.0.0.1:5', '--app=about:blank',
  ]));
  expect(args.join(' ')).not.toContain('remote-debugging-port');
});

const processes = () => process.platform === 'win32'
  ? execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "name='chrome.exe'" | % CommandLine`], { encoding: 'utf8' })
  : execFileSync('ps', ['axww', '-o', 'command'], { encoding: 'utf8' });

// 実際の Chrome を開くため、CCTL_CHROME=1 を付けたときだけ動かす
test.runIf(process.env.CCTL_CHROME)('実際の Chrome: URL を見せずにログインし、別のページに cookie を渡さず、閉じると消える', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'cctl-')), hidden = ['--window-position=-32000,-32000'];
  let logins = 0;
  const stolen: unknown[] = [];
  const evil = http.createServer((q, r) => { stolen.push(q.headers.cookie); r.end('x'); });
  await new Promise<void>(ok => evil.listen(0, '127.0.0.1', ok));
  const m = new Manager({ home, url: '', claude: [process.execPath] });
  const s = await startServer({ manager: m, port: 0, webDir: path.resolve('dist/web'), onLogin: () => { logins++; } });
  const w = new ChromeWindow(home, s.url, hidden), dirs = () => readdirSync(home).filter(f => f.startsWith('chrome-'));
  try {
    await w.open(() => s.issueLogin());
    await vi.waitFor(() => { if (logins !== 1) throw new Error('まだ'); }, { timeout: 10000 });
    expect(processes()).toContain(dirs()[0]);
    expect(processes()).not.toContain('login?t=');
    const other = spawn(findChrome(), [`--user-data-dir=${path.join(home, dirs()[0]!)}`, '--incognito', ...hidden, `http://127.0.0.1:${(evil.address() as AddressInfo).port}/`], { stdio: 'ignore' });
    await new Promise(r => setTimeout(r, 4000));
    other.kill();
    expect(stolen).toEqual([]);
    const [first] = dirs();
    await w.open(() => s.issueLogin());
    await vi.waitFor(() => { if (logins !== 2) throw new Error('まだ'); }, { timeout: 10000 });
    expect(dirs()).toHaveLength(1);
    expect(dirs()[0]).not.toBe(first);
  } finally {
    await w.close();
    evil.close();
    await m.shutdown();
    await s.close();
  }
  expect(dirs()).toEqual([]);
}, 50000);

test.runIf(process.env.CCTL_CHROME)('実際の Chrome: 開くたびに、設定した拡大率を使う', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'cctl-')), seen: number[] = [];
  const page = http.createServer((q, r) => {
    const v = new URL(q.url!, 'http://x').searchParams.get('dpr');
    if (v) seen.push(Number(v));
    r.setHeader('content-type', 'text/html').end('<script>fetch("/?dpr=" + devicePixelRatio)</script>');
  });
  await new Promise<void>(ok => page.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/`, w = new ChromeWindow(home, url, ['--window-position=-32000,-32000']);
  try {
    for (const [i, zoom] of [100, 150, 125].entries()) {
      await w.open(() => url, zoom);
      await vi.waitFor(() => { if (seen.length !== i + 1) throw new Error('まだ'); }, { timeout: 10000 });
    }
  } finally {
    await w.close();
    page.close();
  }
  expect(seen[1]! / seen[0]!).toBeCloseTo(1.5, 1);
  expect(seen[2]! / seen[0]!).toBeCloseTo(1.25, 1);
}, 50000);
