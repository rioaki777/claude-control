import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startServer } from '../src/server/http.ts';
import { Manager } from '../src/server/manager.ts';
import type { Command, ServerMsg } from '../src/shared/protocol.ts';

let m: Manager, server: Awaited<ReturnType<typeof startServer>>, home: string, cookie: string;
beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'cctl-h-'));
  const webDir = path.join(home, 'web');
  mkdirSync(webDir); writeFileSync(path.join(webDir, 'index.html'), '<title>画面</title>'); writeFileSync(path.join(home, 'secret.txt'), 'x');
  m = new Manager({ home, url: '', claude: [process.execPath, path.resolve('test/fake-claude.mjs')] });
  server = await startServer({ manager: m, port: 0, webDir });
  cookie = (await login()).cookie!;
});
afterEach(async () => { await m.shutdown(); await server.close(); });

const login = async (url = server.issueLogin()) => {
  const r = await fetch(url, { redirect: 'manual' });
  return { status: r.status, location: r.headers.get('location'), set: r.headers.get('set-cookie'), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const get = (p: string, headers: Record<string, string> = { cookie }) => new Promise<{ status: number; body: string }>((ok, no) =>
  http.get(server.url + p, { headers }, r => { let body = ''; r.on('data', c => { body += c; }).on('end', () => ok({ status: r.statusCode!, body })); }).on('error', no));
const command = async (c: Command | object, headers: Record<string, string> = { cookie }) => {
  const r = await fetch(`${server.url}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(c) });
  return { status: r.status, ...(await r.json().catch(() => ({})) as { id?: string; error?: string }) };
};
const connect = (headers: Record<string, string>) => new Promise<{ ws: WebSocket; got: ServerMsg[] } | number>(ok => {
  const got: ServerMsg[] = [], ws = new WebSocket(server.url.replace('http', 'ws') + '/ws', { headers });
  ws.on('message', d => got.push(JSON.parse(String(d))));
  ws.on('open', () => ok({ ws, got })).on('unexpected-response', (_, r) => ok(r.statusCode!)).on('error', () => {});
});
const until = (f: () => unknown) => vi.waitFor(() => { if (!f()) throw new Error('まだ'); }, { timeout: 8000, interval: 20 });

test('ログインすると cookie が付き、画面を返す', async () => {
  const url = server.issueLogin(), r = await login(url);
  expect(r).toMatchObject({ status: 302, location: '/', set: expect.stringMatching(/HttpOnly.*SameSite=Strict/) });
  expect(r.cookie!.slice(5)).not.toBe(new URL(url).searchParams.get('t'));
  expect(await get('/', { cookie: r.cookie! })).toMatchObject({ status: 200, body: '<title>画面</title>' });
});

test('ログイン URL は1回しか使えず、作り直すと前の URL は無効になる', async () => {
  const first = server.issueLogin(), second = server.issueLogin();
  expect((await login(first)).status).toBe(401);
  expect((await login(second)).status).toBe(302);
  expect(await login(second)).toMatchObject({ status: 401, set: null });
});

test('ログイン URL は期限が過ぎると使えない', async () => {
  const s = await startServer({ manager: m, port: 0, webDir: home, loginMs: 30 }), url = s.issueLogin();
  await new Promise(r => setTimeout(r, 60));
  expect((await login(url)).status).toBe(401);
  await s.close();
});

test('使えない URL では、いまの画面のログインは切れない', async () => {
  server.issueLogin();
  await login(`${server.url}/login?t=wrong`);
  expect((await get('/')).status).toBe(200);
});

test('新しくログインすると、前の画面は接続を切られ、命令も使えない', async () => {
  const old = await connect({ cookie, origin: server.url });
  if (typeof old === 'number') throw new Error(String(old));
  const closed = new Promise<number>(ok => old.ws.on('close', ok));
  await login();
  expect(await closed).toBe(4001);
  expect((await get('/')).status).toBe(401);
  expect((await command({ type: 'addRepo', path: home })).status).toBe(401);
  expect(await connect({ cookie, origin: server.url })).toBe(401);
});

test('ログインがあるたびに知らせる', async () => {
  let n = 0;
  const s = await startServer({ manager: m, port: 0, webDir: home, onLogin: () => { n++; } }), url = s.issueLogin();
  await login(url); await login(url);
  expect(n).toBe(1);
  await s.close();
});

test('リンクは http と https だけを普段のブラウザに渡す', async () => {
  const opened: string[] = [];
  const s = await startServer({ manager: m, port: 0, webDir: home, openLink: u => { opened.push(u); } }), c = (await login(s.issueLogin())).cookie!;
  const link = (url: string) => fetch(`${s.url}/api/command`, { method: 'POST', headers: { cookie: c }, body: JSON.stringify({ type: 'link', url }) }).then(r => r.status);
  expect(await link('http://localhost:3000/a b')).toBe(200);
  expect([await link('file:///etc/passwd'), await link('-a Calculator'), await link('javascript:1')]).toEqual([400, 400, 400]);
  expect(opened).toEqual(['http://localhost:3000/a%20b']);
  await s.close();
});

test('cookie か合言葉がなければ 401', async () => {
  expect((await get('/', {})).status).toBe(401);
  expect((await get('/login?t=wrong', {})).status).toBe(401);
  expect((await command({ type: 'addRepo', path: home }, {})).status).toBe(401);
  expect(await connect({ origin: server.url })).toBe(401);
});

test('拒否する WebSocket の相手が途中で切っても、アプリは落ちない', async () => {
  const port = Number(new URL(server.url).port);
  await Promise.all(Array.from({ length: 10 }, () => new Promise<void>(ok => {
    const c = net.connect(port, '127.0.0.1', () => {
      c.write('GET /ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
      c.on('data', () => c.resetAndDestroy());
    });
    c.on('error', () => {}).on('close', () => ok());
  })));
  await new Promise(r => setTimeout(r, 100));
  expect((await get('/')).status).toBe(200);
});

test('Host が違うと 403、Origin が違う WebSocket と命令も 403', async () => {
  expect((await get('/', { cookie, host: 'evil.example' })).status).toBe(403);
  expect(await connect({ cookie, origin: 'http://evil.example' })).toBe(403);
  expect((await command({ type: 'addRepo', path: home }, { cookie, origin: 'http://evil.example' })).status).toBe(403);
});

test('画面のフォルダの外は返さない', async () => {
  expect((await get('/..%2fsecret.txt')).status).toBe(404);
  expect((await get('/%2e%2e/secret.txt')).status).toBe(404);
});

test('命令で repo、層、セッションを作り、誤りは理由を返す', async () => {
  const repo = (await command({ type: 'addRepo', path: home })).id!;
  const layer = (await command({ type: 'addLayer', parentId: repo, name: '決済' })).id!;
  const s = (await command({ type: 'create', containerId: layer, title: '文言' })).id!;
  expect(m.board.repos[0]!.layers[0]!.sessionIds).toEqual([s]);
  expect(await command({ type: 'remove', id: layer })).toMatchObject({ status: 400, error: '中身のある層は削除できません' });
  expect(await command({ type: 'addRepo', path: path.join(home, 'none') })).toMatchObject({ status: 400, error: expect.stringContaining('フォルダが見つかりません') });
  expect(await command({ type: 'なにか' })).toMatchObject({ status: 400 });
  await command({ type: 'remove', id: s });
  expect(m.board.sessions).toEqual({});
});

test('パスの ~ はホームフォルダとして扱う', async () => {
  await command({ type: 'addRepo', path: '~' });
  expect(m.board.repos[0]!.path.toLowerCase()).toBe(homedir().toLowerCase());
});

test('設定は範囲を確かめて保存する', async () => {
  expect((await command({ type: 'settings', settings: { sound: false } })).status).toBe(200);
  expect(m.board.settings).toMatchObject({ sound: false, addLimit: 10 });
  expect(await command({ type: 'settings', settings: { addLimit: 0 } })).toMatchObject({ status: 400 });
  expect((await command({ type: 'settings', settings: { zoom: 150 } })).status).toBe(200);
  expect(m.board.settings.zoom).toBe(150);
  for (const zoom of [40, 310, 1.5, '150']) expect(await command({ type: 'settings', settings: { zoom } })).toMatchObject({ status: 400 });
  expect(m.board.settings.zoom).toBe(150);
});

test('カードの合言葉では命令を使えず、cookie では agent の経路を使えない', async () => {
  const repo = (await command({ type: 'addRepo', path: home })).id!;
  await command({ type: 'create', containerId: repo, title: 't' });
  const r = await fetch(`${server.url}/agent/overview`, { method: 'POST', headers: { cookie }, body: '{}' });
  expect(r.status).toBe(401);
  const token = m.issueToken(Object.keys(m.board.sessions)[0]!);
  for (const headers of [{ authorization: `Bearer ${token}` }, { cookie: `cctl=${token}` }]) {
    expect((await command({ type: 'addRepo', path: home }, headers as never)).status).toBe(401);
    expect(await connect({ ...headers, origin: server.url } as never)).toBe(401);
  }
  for (const route of ['start', 'answer', 'input', 'open']) {
    const x = await fetch(`${server.url}/agent/${route}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
    expect(x.status).toBe(404);
  }
});

test('接続すると盤面が届き、attach すると写しのあとに出力が届く', async () => {
  const c = await connect({ cookie, origin: server.url });
  if (typeof c === 'number') throw new Error(String(c));
  const repo = (await command({ type: 'addRepo', path: home })).id!, id = (await command({ type: 'create', containerId: repo, title: 't' })).id!;
  await until(() => c.got.some(x => x.type === 'board' && x.board.sessions[id]));
  const send = (x: object) => c.ws.send(JSON.stringify(x)), text = () => c.got.map(x => ('data' in x ? x.data : '')).join('');
  send({ type: 'attach', id, cols: 90, rows: 30 });
  await until(() => text().includes('SessionStart'));
  send({ type: 'input', id, data: 'hello\r' });
  await until(() => text().includes('"hello'));
  const types = c.got.filter(x => 'data' in x).map(x => x.type);
  expect(types[0]).toBe('snapshot');
  expect(types.filter(x => x === 'snapshot')).toHaveLength(1);
  send({ type: 'detach', id });
  c.ws.send('こわれた入力');
  send({ type: 'input', id: 'none', data: 'x' });
  expect((await get('/')).status).toBe(200);
  c.ws.close();
});

test('文字数だけが同じ cookie を送られても、アプリは落ちない', async () => {
  const { host } = new URL(server.url);
  const answer = await new Promise<string>(ok => {
    const c = net.connect(Number(new URL(server.url).port), '127.0.0.1', () =>
      c.write(Buffer.from(`GET /ws HTTP/1.1\r\nHost: ${host}\r\nOrigin: http://${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: cctl=${'\xe9'.repeat(48)}\r\n\r\n`, 'latin1')));
    c.on('data', d => ok(String(d))).on('error', () => {});
  });
  expect(answer).toContain('401');
});

test('送り終える前に別の画面がログインした命令は、実行しない', async () => {
  const { port } = new URL(server.url), body = JSON.stringify({ type: 'addRepo', path: home });
  const status = await new Promise<number>(ok => {
    const q = http.request({ host: '127.0.0.1', port, path: '/api/command', method: 'POST', headers: { cookie, 'content-length': Buffer.byteLength(body) } }, r => { r.resume(); ok(r.statusCode!); });
    q.write(body.slice(0, 5));
    setTimeout(() => void login().then(() => q.end(body.slice(5))), 100);
  });
  expect(status).toBe(401);
  expect(m.board.repos).toEqual([]);
});
